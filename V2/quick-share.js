/**
 * Vocabeln Quick-Share & Geräte-Verknüpfung (Direkt-Abgleich im selben WLAN oder Hotspot)
 *
 * - Geräte können in den Einstellungen dauerhaft miteinander verknüpft werden (`vocabeln_paired_devices_v1`).
 * - Verknüpfte Geräte gleichen sich automatisch im Hintergrund ab, sobald beide Apps offen sind
 *   oder sich ein Lernstand ändert.
 * - `mergeBackupSnapshots(local, remote)` führt beide Stände intelligent zusammen (per Zeitstempel,
 *   höherem Fortschritt & Vereinigungsmenge), sodass kein Gerät das andere jemals zurücksetzt.
 */

const PAIRED_DEVICES_KEY = 'vocabeln_paired_devices_v1';
const DEVICE_ID_KEY = 'vocabeln_qs_device_id_v1';

function toTs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

function progressEntryScore(entry) {
  if (!entry || typeof entry !== 'object') return 0;
  const ts = Math.max(
    toTs(entry.lastReviewedAt),
    toTs(entry.lastReviewed),
    toTs(entry.fsrs?.last_review),
    toTs(entry.updatedAt),
    toTs(entry.reviewedAt),
    toTs(entry.lastSeenAt)
  );
  if (ts > 0) return ts;
  const statusRank = entry.status === 'mastered' ? 3 : entry.status === 'learning' ? 2 : 1;
  const reps = Number(entry.repetitions || entry.reviews || 0);
  const hist = Array.isArray(entry.history) ? entry.history.length : 0;
  return statusRank * 10000 + reps * 100 + hist;
}

function mergeProgressMaps(localProg = {}, remoteProg = {}) {
  const out = {};
  const keys = new Set([...Object.keys(localProg || {}), ...Object.keys(remoteProg || {})]);
  for (const id of keys) {
    const a = localProg?.[id];
    const b = remoteProg?.[id];
    if (!a) {
      out[id] = b;
      continue;
    }
    if (!b) {
      out[id] = a;
      continue;
    }
    const scoreA = progressEntryScore(a);
    const scoreB = progressEntryScore(b);
    const winner = scoreB > scoreA ? b : a;
    const loser = scoreB > scoreA ? a : b;
    const histMap = new Map();
    for (const h of [...(loser.history || []), ...(winner.history || [])]) {
      const k = `${h?.at || h?.date || ''}|${h?.outcome || ''}`;
      if (!histMap.has(k)) histMap.set(k, h);
    }
    out[id] = {
      ...loser,
      ...winner,
      ...(histMap.size ? { history: Array.from(histMap.values()).slice(-40) } : {}),
    };
  }
  return out;
}

function mergeStreak(localStreak, remoteStreak) {
  const a = localStreak && typeof localStreak === 'object' ? localStreak : { count: 0, lastDate: null };
  const b = remoteStreak && typeof remoteStreak === 'object' ? remoteStreak : { count: 0, lastDate: null };
  const da = a.lastDate || '';
  const db = b.lastDate || '';
  if (da === db) {
    return { ...a, ...b, count: Math.max(Number(a.count || 0), Number(b.count || 0)), lastDate: da || db || null };
  }
  const newer = db > da ? b : a;
  return {
    ...newer,
    count: Math.max(Number(newer.count || 0), db === da ? Number(a.count || 0) : 0),
  };
}

function mergeByIdArray(localArr = [], remoteArr = []) {
  const map = new Map();
  for (const item of [...(Array.isArray(localArr) ? localArr : []), ...(Array.isArray(remoteArr) ? remoteArr : [])]) {
    if (!item || typeof item !== 'object') continue;
    const id = item.id || item.word || JSON.stringify(item);
    const prev = map.get(id);
    if (!prev || toTs(item.updatedAt) >= toTs(prev.updatedAt)) {
      map.set(id, item);
    }
  }
  return Array.from(map.values());
}

function mergeDailyLoop(localLoop, remoteLoop) {
  if (!localLoop) return remoteLoop || null;
  if (!remoteLoop) return localLoop;
  const optedInIds = Array.from(new Set([...(localLoop.optedInIds || []), ...(remoteLoop.optedInIds || [])]));
  const customLoopWords = mergeByIdArray(localLoop.customLoopWords, remoteLoop.customLoopWords);
  const srsById = mergeProgressMaps(localLoop.srsById || {}, remoteLoop.srsById || {});
  const localSess = localLoop.session || {};
  const remoteSess = remoteLoop.session || {};
  const useRemoteSess = (remoteSess.dateKey || '') > (localSess.dateKey || '');
  const sameDay = (remoteSess.dateKey || '') === (localSess.dateKey || '');
  const session = sameDay
    ? {
        ...localSess,
        ...remoteSess,
        queueIds: Array.from(new Set([...(localSess.queueIds || []), ...(remoteSess.queueIds || [])])),
        doneIds: Array.from(new Set([...(localSess.doneIds || []), ...(remoteSess.doneIds || [])])),
      }
    : useRemoteSess
      ? remoteSess
      : localSess;
  const loopStreak = mergeStreak(localLoop.loopStreak, remoteLoop.loopStreak);
  return {
    ...localLoop,
    ...remoteLoop,
    optedInIds,
    customLoopWords,
    srsById,
    session,
    loopStreak,
  };
}

function mergeBookReader(localBr, remoteBr) {
  if (!localBr) return remoteBr || null;
  if (!remoteBr) return localBr;
  const lessonMap = new Map();
  for (const l of localBr.lessons || []) {
    if (l?.id) lessonMap.set(l.id, l);
  }
  for (const r of remoteBr.lessons || []) {
    if (!r?.id) continue;
    const p = lessonMap.get(r.id);
    if (!p) {
      lessonMap.set(r.id, r);
    } else {
      const newer = toTs(r.updatedAt) >= toTs(p.updatedAt) ? r : p;
      const older = newer === r ? p : r;
      lessonMap.set(r.id, {
        ...older,
        ...newer,
        currentPage: Math.max(Number(p.currentPage || 0), Number(r.currentPage || 0)),
        cards: { ...(older.cards || {}), ...(newer.cards || {}) },
        underlines: { ...(older.underlines || {}), ...(newer.underlines || {}) },
      });
    }
  }
  return {
    ...localBr,
    ...remoteBr,
    lessons: Array.from(lessonMap.values()),
  };
}

function mergeVocabCalendar(localCal, remoteCal) {
  if (!localCal) return remoteCal || null;
  if (!remoteCal) return localCal;
  const out = { ...localCal };
  for (const [dateKey, rVal] of Object.entries(remoteCal || {})) {
    const lVal = out[dateKey];
    if (!lVal) {
      out[dateKey] = rVal;
    } else if (Array.isArray(lVal) && Array.isArray(rVal)) {
      out[dateKey] = Array.from(new Set([...lVal, ...rVal]));
    } else if (typeof lVal === 'object' && typeof rVal === 'object') {
      const words = Array.from(new Set([...(lVal.words || []), ...(rVal.words || [])]));
      out[dateKey] = {
        ...lVal,
        ...rVal,
        ...(words.length ? { words } : {}),
        count: Math.max(Number(lVal.count || 0), Number(rVal.count || 0), words.length),
      };
    }
  }
  return out;
}

function mergeAntiShelfHelp(localAsh, remoteAsh) {
  if (!localAsh) return remoteAsh || null;
  if (!remoteAsh) return localAsh;
  const rank = { NEW: 1, EXPIRED_DECAYED: 1, STUDIED: 2, APPLIED: 3, TAUGHT: 4, MASTERED: 5 };
  const items = { ...(localAsh.items || {}) };
  for (const [k, rItem] of Object.entries(remoteAsh.items || {})) {
    const lItem = items[k];
    if (!lItem) {
      items[k] = rItem;
    } else {
      const lScore = toTs(lItem.updatedAt) || (rank[lItem.state] || 0) * 1000;
      const rScore = toTs(rItem.updatedAt) || (rank[rItem.state] || 0) * 1000;
      items[k] = rScore > lScore ? { ...lItem, ...rItem } : { ...rItem, ...lItem };
    }
  }
  return {
    ...localAsh,
    ...remoteAsh,
    items,
    frenchCards: { ...(localAsh.frenchCards || {}), ...(remoteAsh.frenchCards || {}) },
    dailySessions: { ...(localAsh.dailySessions || {}), ...(remoteAsh.dailySessions || {}) },
    extractedModules: mergeByIdArray(localAsh.extractedModules, remoteAsh.extractedModules),
  };
}

export function mergeBackupSnapshots(localSnap, remoteSnap) {
  if (!localSnap || typeof localSnap !== 'object') return remoteSnap;
  if (!remoteSnap || typeof remoteSnap !== 'object') return localSnap;

  const localIsNewer = toTs(localSnap.exportedAt) >= toTs(remoteSnap.exportedAt);
  const recentTriage = Array.from(
    new Set([...(localSnap.recentTriage || []), ...(remoteSnap.recentTriage || [])])
  ).slice(-60);

  return {
    schemaVersion: Math.max(Number(localSnap.schemaVersion || 3), Number(remoteSnap.schemaVersion || 3)),
    appVersion: (localIsNewer ? localSnap.appVersion : remoteSnap.appVersion) || localSnap.appVersion || remoteSnap.appVersion,
    exportedAt: new Date(Math.max(toTs(localSnap.exportedAt), toTs(remoteSnap.exportedAt), Date.now())).toISOString(),
    progress: mergeProgressMaps(localSnap.progress, remoteSnap.progress),
    customWords: mergeByIdArray(localSnap.customWords, remoteSnap.customWords),
    customMnemonics: { ...(localSnap.customMnemonics || {}), ...(remoteSnap.customMnemonics || {}) },
    recentTriage,
    streak: mergeStreak(localSnap.streak, remoteSnap.streak),
    abiturProgress:
      localSnap.abiturProgress || remoteSnap.abiturProgress
        ? { ...(localSnap.abiturProgress || {}), ...(remoteSnap.abiturProgress || {}) }
        : null,
    antiShelfHelp: mergeAntiShelfHelp(localSnap.antiShelfHelp, remoteSnap.antiShelfHelp),
    dopamineFeed:
      localSnap.dopamineFeed || remoteSnap.dopamineFeed
        ? {
            ...(localIsNewer ? remoteSnap.dopamineFeed : localSnap.dopamineFeed),
            ...(localIsNewer ? localSnap.dopamineFeed : remoteSnap.dopamineFeed),
            userVocabStatus: {
              ...(localSnap.dopamineFeed?.userVocabStatus || {}),
              ...(remoteSnap.dopamineFeed?.userVocabStatus || {}),
            },
            customClips: mergeByIdArray(localSnap.dopamineFeed?.customClips, remoteSnap.dopamineFeed?.customClips).slice(0, 30),
          }
        : null,
    dailyLoop: mergeDailyLoop(localSnap.dailyLoop, remoteSnap.dailyLoop),
    bookReader: mergeBookReader(localSnap.bookReader, remoteSnap.bookReader),
    vocabCalendar: mergeVocabCalendar(localSnap.vocabCalendar, remoteSnap.vocabCalendar),
  };
}

export function initQuickShareController({
  buildFullSnapshot,
  applyFullSnapshot,
  showToast,
}) {
  let peers = [];
  let pendingIncoming = null; // { fromId, fromName, parsed, summary }
  let sendingToId = '';
  let isApplyingSync = false;
  let autoSyncTimer = null;
  const syncedThisSession = new Set();

  const hasNativeQuickShare = () =>
    typeof window !== 'undefined' &&
    Boolean(window.AndroidQuickShare) &&
    typeof window.AndroidQuickShare.startDiscovery === 'function';

  function getOrCreateDeviceId() {
    try {
      let id = localStorage.getItem(DEVICE_ID_KEY);
      if (!id) {
        id = 'dev_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        localStorage.setItem(DEVICE_ID_KEY, id);
      }
      return id;
    } catch {
      return 'dev_local';
    }
  }

  function loadPairedDevices() {
    try {
      const raw = localStorage.getItem(PAIRED_DEVICES_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function savePairedDevices(list) {
    try {
      localStorage.setItem(PAIRED_DEVICES_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }

  function normalizeName(name) {
    return String(name || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function isDevicePaired({ id, name }) {
    const paired = loadPairedDevices();
    const norm = normalizeName(name);
    return paired.some((d) => (id && d.deviceId && d.deviceId === id) || (norm && normalizeName(d.name) === norm));
  }

  function pairDevice({ deviceId, name }) {
    const paired = loadPairedDevices();
    const norm = normalizeName(name);
    const existing = paired.find((d) => (deviceId && d.deviceId === deviceId) || (norm && normalizeName(d.name) === norm));
    if (existing) {
      if (deviceId) existing.deviceId = deviceId;
      if (name) existing.name = name;
      existing.lastSyncedAt = new Date().toISOString();
    } else {
      paired.push({
        deviceId: deviceId || '',
        name: name || 'Vocabeln-Gerät',
        pairedAt: new Date().toISOString(),
      });
    }
    savePairedDevices(paired);
  }

  function unpairDevice({ deviceId, name }) {
    const norm = normalizeName(name);
    const next = loadPairedDevices().filter(
      (d) => !((deviceId && d.deviceId === deviceId) || (norm && normalizeName(d.name) === norm))
    );
    savePairedDevices(next);
  }

  function getOwnDeviceName() {
    try {
      if (hasNativeQuickShare() && typeof window.AndroidQuickShare.getDeviceName === 'function') {
        const n = window.AndroidQuickShare.getDeviceName();
        if (n && n.trim()) return n.trim();
      }
    } catch {
      // ignore
    }
    return /tablet|ipad/i.test(navigator.userAgent || '') ? 'Tablet' : 'Gerät';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function summarizeSnapshot(parsed) {
    const progressCount = parsed?.progress && typeof parsed.progress === 'object' ? Object.keys(parsed.progress).length : 0;
    const streak = Number(parsed?.streak?.count || 0);
    const customCount = Array.isArray(parsed?.customWords) ? parsed.customWords.length : 0;
    const parts = [`${progressCount} Wörter`];
    if (streak > 0) parts.push(`${streak} Tage Serie`);
    if (customCount > 0) parts.push(`${customCount} eigene`);
    return parts.join(' · ');
  }

  function buildOutgoingPayload(mode = 'manual') {
    const snap = buildFullSnapshot();
    snap.deviceMeta = {
      deviceId: getOrCreateDeviceId(),
      deviceName: getOwnDeviceName(),
      mode,
    };
    return JSON.stringify(snap);
  }

  function renderPairedList() {
    const pairedEl = document.getElementById('qs-paired-list');
    if (!pairedEl) return;
    const paired = loadPairedDevices();
    if (!paired.length) {
      pairedEl.innerHTML =
        '<p class="muted" style="margin:4px 0;">Noch kein Gerät verknüpft. Tippe oben bei einem gefundenen Gerät auf „Verknüpfen“.</p>';
      return;
    }
    pairedEl.innerHTML = paired
      .map((d) => {
        const onlinePeer = peers.find((p) => normalizeName(p.name) === normalizeName(d.name));
        return `
          <div class="clean-word-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <div style="min-width:0;">
              <strong>${escapeHtml(d.name)}</strong>
              <div class="clean-word-meta">${onlinePeer ? 'Online im selben WLAN/Hotspot' : 'Aktuell offline'}</div>
            </div>
            <button type="button" class="btn btn-secondary btn-sm qs-unpair-btn" data-name="${escapeHtml(d.name)}" data-device-id="${escapeHtml(d.deviceId || '')}">
              Trennen
            </button>
          </div>
        `;
      })
      .join('');

    pairedEl.querySelectorAll('.qs-unpair-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        unpairDevice({ deviceId: btn.dataset.deviceId, name: btn.dataset.name });
        renderPeerList();
        showToast?.(`Verknüpfung mit ${btn.dataset.name} gelöst.`);
      });
    });
  }

  function renderPeerList() {
    const listEl = document.getElementById('qs-peer-list');
    const statusEl = document.getElementById('qs-status-line');
    renderPairedList();
    if (!listEl || !statusEl) return;

    const native = hasNativeQuickShare();
    const ownName = getOwnDeviceName();

    if (!native) {
      statusEl.textContent =
        'Im Browser nicht direkt verfügbar — nutze die Android-App auf beiden Geräten (im selben WLAN/Hotspot) oder teile die Backup-Datei.';
      listEl.innerHTML = '';
      return;
    }

    statusEl.textContent = `Sichtbar als „${ownName}“ · beide Apps im selben WLAN oder Hotspot öffnen.`;

    if (!peers.length) {
      listEl.innerHTML =
        '<p class="muted" style="margin:4px 0;">Noch kein anderes Gerät gefunden. Öffne Vocabeln auf dem zweiten Gerät.</p>';
      return;
    }

    listEl.innerHTML = peers
      .map((p) => {
        const busy = sendingToId === p.id;
        const paired = isDevicePaired({ name: p.name });
        return `
          <div class="clean-word-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div style="min-width:0;">
              <strong>${escapeHtml(p.name || 'Vocabeln-Gerät')}</strong>
              <div class="clean-word-meta">${escapeHtml(p.host || '')}${paired ? ' · Verknüpft' : ''}</div>
            </div>
            <div class="btn-row" style="gap:6px;">
              <button type="button" class="btn btn-secondary btn-sm qs-pair-toggle-btn" data-peer-name="${escapeHtml(p.name || '')}">
                ${paired ? 'Verknüpft ✓' : 'Verknüpfen'}
              </button>
              <button type="button" class="btn btn-primary btn-sm qs-send-btn" data-peer-id="${escapeHtml(p.id)}" ${busy ? 'disabled' : ''}>
                ${busy ? 'Gleicht ab…' : 'Jetzt abgleichen'}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.qs-pair-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.peerName;
        if (isDevicePaired({ name })) {
          unpairDevice({ name });
          showToast?.(`Verknüpfung mit ${name} gelöst.`);
        } else {
          pairDevice({ name });
          showToast?.(`${name} verknüpft — Abgleich läuft ab sofort automatisch im Hintergrund!`);
          const peer = peers.find((x) => normalizeName(x.name) === normalizeName(name));
          if (peer) sendToPeer(peer, 'pair_sync');
        }
        renderPeerList();
      });
    });

    listEl.querySelectorAll('.qs-send-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const peer = peers.find((x) => x.id === btn.dataset.peerId);
        if (!peer) return;
        sendToPeer(peer, isDevicePaired({ name: peer.name }) ? 'pair_sync' : 'manual');
      });
    });
  }

  function sendToPeer(peer, mode = 'manual') {
    if (!hasNativeQuickShare()) return;
    try {
      const jsonStr = buildOutgoingPayload(mode);
      if (mode === 'manual') {
        sendingToId = peer.id;
        renderPeerList();
      }
      window.AndroidQuickShare.sendSnapshot(peer.host, Number(peer.port), getOwnDeviceName(), jsonStr);
    } catch (err) {
      sendingToId = '';
      renderPeerList();
      if (mode === 'manual') showToast?.(`Senden fehlgeschlagen: ${err?.message || 'Fehler'}`);
    }
  }

  function syncAllPairedPeers() {
    if (!hasNativeQuickShare() || isApplyingSync) return;
    for (const peer of peers) {
      if (isDevicePaired({ name: peer.name })) {
        sendToPeer(peer, 'pair_sync');
      }
    }
  }

  function scheduleBackgroundSync() {
    if (isApplyingSync || !hasNativeQuickShare()) return;
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = null;
      syncAllPairedPeers();
    }, 3500);
  }

  function applyMergedSnapshot(remoteSnap, sourceLabel) {
    isApplyingSync = true;
    try {
      const localSnap = buildFullSnapshot();
      const merged = mergeBackupSnapshots(localSnap, remoteSnap);
      applyFullSnapshot(merged, sourceLabel);
      return { localSnap, merged };
    } finally {
      setTimeout(() => {
        isApplyingSync = false;
      }, 400);
    }
  }

  function openQuickShareModal() {
    const modal = document.getElementById('quick-share-modal');
    if (!modal) return;
    if (hasNativeQuickShare()) {
      try {
        window.AndroidQuickShare.startDiscovery(getOwnDeviceName());
        const raw = window.AndroidQuickShare.getPeersJson?.();
        if (raw) peers = JSON.parse(raw) || [];
      } catch {
        // ignore
      }
    }
    renderPeerList();
    modal.classList.remove('hidden');
  }

  function closeQuickShareModal() {
    document.getElementById('quick-share-modal')?.classList.add('hidden');
  }

  function showIncomingPrompt() {
    const modal = document.getElementById('quick-share-receive-modal');
    const infoEl = document.getElementById('qs-incoming-summary');
    if (!modal || !infoEl || !pendingIncoming) return;
    infoEl.innerHTML = `<strong>${escapeHtml(pendingIncoming.fromName)}</strong> möchte einen Lernstand abgleichen:<br><span class="muted">${escapeHtml(pendingIncoming.summary)}</span>`;
    modal.classList.remove('hidden');
  }

  function hideIncomingPrompt() {
    pendingIncoming = null;
    document.getElementById('quick-share-receive-modal')?.classList.add('hidden');
  }

  async function shareViaSystemSheet() {
    try {
      const snap = buildFullSnapshot();
      const jsonStr = JSON.stringify(snap, null, 2);
      if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.shareBackupFile === 'function') {
        const raw = window.AndroidBackup.shareBackupFile(jsonStr);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed?.ok) return;
      }
      const file = new File([jsonStr], 'Vocabeln_Lernstand.json', { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: 'Vocabeln Lernstand',
          text: 'Lernstand zwischen Geräten austauschen',
          files: [file],
        });
        return;
      }
      if (navigator.share) {
        await navigator.share({
          title: 'Vocabeln Lernstand',
          text: jsonStr,
        });
        return;
      }
      showToast?.('System-Teilen wird in diesem Browser nicht unterstützt — nutze „Fortschritt sichern“.');
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast?.(`Teilen abgebrochen: ${err?.message || ''}`);
      }
    }
  }

  // Bind UI controls
  document.getElementById('quick-share-open-btn')?.addEventListener('click', openQuickShareModal);
  document.getElementById('close-quick-share-btn')?.addEventListener('click', closeQuickShareModal);
  document.getElementById('qs-refresh-btn')?.addEventListener('click', () => {
    if (hasNativeQuickShare()) {
      try {
        window.AndroidQuickShare.stopDiscovery();
        window.AndroidQuickShare.startDiscovery(getOwnDeviceName());
      } catch {
        // ignore
      }
    }
    renderPeerList();
  });
  document.getElementById('qs-fallback-share-btn')?.addEventListener('click', shareViaSystemSheet);
  document.getElementById('share-backup-btn')?.addEventListener('click', shareViaSystemSheet);

  function acceptIncoming(andPair) {
    if (!pendingIncoming) return;
    try {
      const { fromId, fromName, parsed } = pendingIncoming;
      if (andPair) {
        pairDevice({ deviceId: fromId, name: fromName });
      }
      const { merged } = applyMergedSnapshot(parsed, `Quick-Share (${fromName})`);
      const peer = peers.find((p) => normalizeName(p.name) === normalizeName(fromName));
      if (peer) sendToPeer(peer, 'pair_sync_ack');
      if (andPair) {
        showToast?.(`${fromName} verknüpft & Lernstände zusammengeführt!`);
      } else {
        showToast?.(`Lernstand mit ${fromName} zusammengeführt!`);
      }
      void merged;
    } catch (err) {
      showToast?.(`Übernahme fehlgeschlagen: ${err?.message || 'Fehler'}`);
    } finally {
      hideIncomingPrompt();
    }
  }

  document.getElementById('qs-accept-btn')?.addEventListener('click', () => acceptIncoming(false));
  document.getElementById('qs-accept-pair-btn')?.addEventListener('click', () => acceptIncoming(true));
  document.getElementById('qs-decline-btn')?.addEventListener('click', () => {
    hideIncomingPrompt();
    showToast?.('Empfangener Lernstand verworfen.');
  });

  // Global callbacks invoked by MainActivity.java
  if (typeof window !== 'undefined') {
    window.addEventListener('vocabeln:state-changed', scheduleBackgroundSync);

    window.__onQuickSharePeers = (jsonStr) => {
      try {
        const arr = JSON.parse(jsonStr);
        peers = Array.isArray(arr) ? arr : [];
      } catch {
        peers = [];
      }
      renderPeerList();
      // Auto-sync with newly appeared paired peers once per discovery appearance
      for (const peer of peers) {
        if (isDevicePaired({ name: peer.name }) && !syncedThisSession.has(peer.id)) {
          syncedThisSession.add(peer.id);
          sendToPeer(peer, 'pair_sync');
        }
      }
    };

    window.__onQuickShareSendResult = (ok, msg) => {
      const wasManual = Boolean(sendingToId);
      sendingToId = '';
      renderPeerList();
      if (!wasManual) return;
      if (ok) {
        showToast?.('Lernstand direkt abgeglichen!');
      } else {
        showToast?.(`Senden fehlgeschlagen: ${msg || 'Gerät nicht erreichbar'}`);
      }
    };

    window.__onQuickShareReceived = (fromName, snapshotJson) => {
      try {
        const parsed = JSON.parse(snapshotJson);
        if (!parsed || typeof parsed !== 'object') return;
        const meta = parsed.deviceMeta || {};
        const senderName = meta.deviceName || fromName || 'Anderes Gerät';
        const senderId = meta.deviceId || '';
        const mode = meta.mode || 'manual';

        const paired = isDevicePaired({ id: senderId, name: senderName });
        if (paired && (mode === 'pair_sync' || mode === 'pair_sync_ack')) {
          pairDevice({ deviceId: senderId, name: senderName });
          const { localSnap, merged } = applyMergedSnapshot(parsed, `Auto-Abgleich (${senderName})`);
          const localCount = Object.keys(localSnap?.progress || {}).length;
          const mergedCount = Object.keys(merged?.progress || {}).length;
          if (mergedCount > localCount) {
            showToast?.(`Mit ${senderName} abgeglichen (${mergedCount} Wörter)`);
          }
          // Reply once with merged state so the sender also gets any newer progress from this device
          if (mode === 'pair_sync') {
            const peer = peers.find((p) => normalizeName(p.name) === normalizeName(senderName));
            if (peer) sendToPeer(peer, 'pair_sync_ack');
          }
          return;
        }

        pendingIncoming = {
          fromId: senderId,
          fromName: senderName,
          parsed,
          summary: summarizeSnapshot(parsed),
        };
        showIncomingPrompt();
      } catch {
        showToast?.('Empfangene Quick-Share-Daten waren ungültig.');
      }
    };

    // Start listening automatically while the Android app is open so paired devices sync immediately
    if (hasNativeQuickShare()) {
      try {
        window.AndroidQuickShare.startDiscovery(getOwnDeviceName());
      } catch {
        // ignore
      }
    }
  }

  return {
    openQuickShareModal,
    closeQuickShareModal,
    mergeBackupSnapshots,
  };
}
