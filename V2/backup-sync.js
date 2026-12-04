/**
 * backup-sync.js — Nahtloses „Lernstand speichern“ & Auto-Wiederherstellung für neue App-Versionen
 *
 * Wenn der Nutzer auf „💾 Lernstand speichern“ klickt:
 *  1. Auf Android (APK): Schreibt über `window.AndroidBackup.saveSnapshot(json)` direkt in
 *     `Downloads/Vocabeln_Lernstand.json` (überlebt Deinstallation & App-Wechsel!)
 *  2. Optional Cloud-Sync über Firebase Firestore (`vocabeln-850b9`), falls konfiguriert.
 *  3. Im Browser: Lädt die JSON-Datei herunter.
 *
 * Beim Start einer NEUEN / leeren App:
 *  - Prüft automatisch `window.AndroidBackup.readLatestSnapshot()` (Downloads/Vocabeln_Lernstand.json)
 *  - Stellt den kompletten Lernstand automatisch wieder her oder bietet 1-Klick-Import an!
 */

import { syncStateToFirestore, loadStateFromFirestore, isFirebaseConfigured } from './firebase-config.js';

export const BACKUP_META_KEY = 'oxford5000_last_backup_meta_v1';

export function createBackupSyncController({
  collectFullSnapshot,
  applyFullSnapshot,
  hasMeaningfulLocalProgress,
  showToast,
  updateRouterStatus,
}) {
  async function saveLearningState({ silent = false, downloadInBrowser = true } = {}) {
    const snapshot = collectFullSnapshot();
    const jsonStr = JSON.stringify(snapshot, null, 2);
    const channels = [];

    // 1. Native Android Shared Downloads Backup (survives uninstall & visible to new app!)
    if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.saveSnapshot === 'function') {
      try {
        const resRaw = window.AndroidBackup.saveSnapshot(jsonStr);
        const res = typeof resRaw === 'string' ? JSON.parse(resRaw) : resRaw;
        if (res?.ok) {
          channels.push(`Android ${res.location || 'Downloads/Vocabeln_Lernstand.json'}`);
        }
      } catch {
        // continue with other channels
      }
    } else if (downloadInBrowser && !silent) {
      // Browser fallback download
      try {
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Vocabeln_Lernstand.json`;
        a.click();
        URL.revokeObjectURL(url);
        channels.push('JSON-Download');
      } catch {
        // ignore
      }
    }

    // 2. Optional Firebase Firestore Cloud Sync
    if (isFirebaseConfigured()) {
      try {
        const cloud = await syncStateToFirestore(snapshot);
        if (cloud?.synced) {
          channels.push('Firebase Cloud');
        }
      } catch {
        // offline — local Android backup already succeeded
      }
    }

    const meta = {
      savedAt: snapshot.exportedAt,
      channels,
    };
    try {
      localStorage.setItem(BACKUP_META_KEY, JSON.stringify(meta));
    } catch {
      // ignore
    }

    if (!silent) {
      const targetMsg = channels.length ? channels.join(' + ') : 'Lokal gespeichert';
      updateRouterStatus?.(`Lernstand gesichert (${targetMsg})`, 1, [
        `Gespeichert: ${targetMsg}`,
        'Neue App-Version erkennt Downloads/Vocabeln_Lernstand.json automatisch.',
      ]);
      showToast?.(`💾 Lernstand gespeichert (${targetMsg}) — neue App erkennt ihn automatisch!`);
    }
    return { ok: true, channels, meta };
  }

  /**
   * Called automatically on app startup.
   * If this is a fresh/newly installed app with empty progress, checks:
   *  1) Android Downloads/Vocabeln_Lernstand.json via `window.AndroidBackup.readLatestSnapshot()`
   *  2) Firebase Firestore (if configured)
   */
  async function tryAutoRestoreOnStartup() {
    const alreadyHasData = Boolean(hasMeaningfulLocalProgress?.());
    if (alreadyHasData) return { restored: false, reason: 'local_data_present' };

    // 1. Check Android Downloads backup written by previous app
    if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.readLatestSnapshot === 'function') {
      try {
        const raw = window.AndroidBackup.readLatestSnapshot();
        if (raw && raw.trim().startsWith('{')) {
          const parsed = JSON.parse(raw);
          if (parsed && (parsed.progress || parsed.dailyLoop || parsed.antiShelfHelp)) {
            applyFullSnapshot(parsed, 'Downloads/Vocabeln_Lernstand.json (Auto-Restore)');
            showToast?.('✅ Gespeicherter Lernstand automatisch aus Downloads wiederhergestellt!');
            return { restored: true, source: 'android_downloads' };
          }
        }
      } catch {
        // ignore parse errors
      }
    }

    // 2. Check Firebase Cloud Snapshot if configured
    if (isFirebaseConfigured()) {
      try {
        const cloud = await loadStateFromFirestore();
        if (cloud?.loaded && cloud.data) {
          applyFullSnapshot(cloud.data, 'Firebase Cloud (Auto-Restore)');
          showToast?.('☁️ Gespeicherter Lernstand automatisch aus der Cloud geladen!');
          return { restored: true, source: 'firebase' };
        }
      } catch {
        // ignore
      }
    }

    return { restored: false, reason: 'no_backup_found' };
  }

  /**
   * Manually triggers Android native document picker (or file input fallback) so even if Android Scoped Storage
   * restricts reading a file created by a different app signature, the user picks `Vocabeln_Lernstand.json` in 1 tap.
   */
  function triggerLoadFromBackup(fileInputEl) {
    if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.readLatestSnapshot === 'function') {
      try {
        const raw = window.AndroidBackup.readLatestSnapshot();
        if (raw && raw.trim().startsWith('{')) {
          const parsed = JSON.parse(raw);
          applyFullSnapshot(parsed, 'Downloads/Vocabeln_Lernstand.json');
          showToast?.('📂 Lernstand direkt aus Downloads/Vocabeln_Lernstand.json geladen!');
          return true;
        }
      } catch {
        // fall through to native file picker
      }
      if (typeof window.AndroidBackup.openBackupPicker === 'function') {
        window.AndroidBackup.openBackupPicker();
        return true;
      }
    }
    fileInputEl?.click();
    return false;
  }

  // Register global callback for Android native file picker (`ACTION_OPEN_DOCUMENT`)
  if (typeof window !== 'undefined') {
    window.__onAndroidBackupPicked = (jsonStr) => {
      try {
        const parsed = JSON.parse(jsonStr);
        applyFullSnapshot(parsed, 'Android-Backup-Datei');
        showToast?.('✅ Lernstand erfolgreich in die neue App übernommen!');
      } catch (err) {
        showToast?.(`⚠️ Backup konnte nicht gelesen werden: ${err.message}`);
      }
    };
  }

  return {
    saveLearningState,
    tryAutoRestoreOnStartup,
    triggerLoadFromBackup,
  };
}
