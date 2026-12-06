/**
 * Vocabeln Quick-Share (Direkt-Austausch im selben WLAN oder Hotspot)
 *
 * Nutzt unter Android `window.AndroidQuickShare` (mDNS / NsdManager `_vocabeln._tcp.` +
 * lokaler HTTP-Push) und bietet im Browser einen Teilen-Dialog (`navigator.share`) als Fallback.
 */

export function initQuickShareController({
  buildFullSnapshot,
  applyFullSnapshot,
  showToast,
}) {
  let peers = [];
  let pendingIncoming = null; // { fromName, parsed, summary }
  let sendingToId = '';

  const hasNativeQuickShare = () =>
    typeof window !== 'undefined' &&
    Boolean(window.AndroidQuickShare) &&
    typeof window.AndroidQuickShare.startDiscovery === 'function';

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

  function renderPeerList() {
    const listEl = document.getElementById('qs-peer-list');
    const statusEl = document.getElementById('qs-status-line');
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
        '<p class="muted" style="margin:8px 0;">Noch kein anderes Gerät gefunden. Öffne Vocabeln auf dem zweiten Gerät.</p>';
      return;
    }

    listEl.innerHTML = peers
      .map((p) => {
        const busy = sendingToId === p.id;
        return `
          <div class="clean-word-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <div style="min-width:0;">
              <strong>${escapeHtml(p.name || 'Vocabeln-Gerät')}</strong>
              <div class="clean-word-meta">${escapeHtml(p.host || '')}</div>
            </div>
            <button type="button" class="btn btn-primary btn-sm qs-send-btn" data-peer-id="${escapeHtml(p.id)}" ${busy ? 'disabled' : ''}>
              ${busy ? 'Sendet…' : 'Lernstand senden'}
            </button>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.qs-send-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const peer = peers.find((x) => x.id === btn.dataset.peerId);
        if (!peer) return;
        sendToPeer(peer);
      });
    });
  }

  function sendToPeer(peer) {
    if (!hasNativeQuickShare()) return;
    try {
      const snap = buildFullSnapshot();
      const jsonStr = JSON.stringify(snap);
      sendingToId = peer.id;
      renderPeerList();
      window.AndroidQuickShare.sendSnapshot(peer.host, Number(peer.port), getOwnDeviceName(), jsonStr);
    } catch (err) {
      sendingToId = '';
      renderPeerList();
      showToast?.(`Senden fehlgeschlagen: ${err?.message || 'Fehler'}`);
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
    infoEl.innerHTML = `<strong>${escapeHtml(pendingIncoming.fromName)}</strong> möchte einen Lernstand übertragen:<br><span class="muted">${escapeHtml(pendingIncoming.summary)}</span>`;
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

  document.getElementById('qs-accept-btn')?.addEventListener('click', () => {
    if (!pendingIncoming) return;
    try {
      applyFullSnapshot(pendingIncoming.parsed, `Quick-Share (${pendingIncoming.fromName})`);
      showToast?.(`Lernstand von ${pendingIncoming.fromName} übernommen!`);
    } catch (err) {
      showToast?.(`Übernahme fehlgeschlagen: ${err?.message || 'Fehler'}`);
    } finally {
      hideIncomingPrompt();
    }
  });
  document.getElementById('qs-decline-btn')?.addEventListener('click', () => {
    hideIncomingPrompt();
    showToast?.('Empfangener Lernstand verworfen.');
  });

  // Global callbacks invoked by MainActivity.java
  if (typeof window !== 'undefined') {
    window.__onQuickSharePeers = (jsonStr) => {
      try {
        const arr = JSON.parse(jsonStr);
        peers = Array.isArray(arr) ? arr : [];
      } catch {
        peers = [];
      }
      renderPeerList();
    };

    window.__onQuickShareSendResult = (ok, msg) => {
      sendingToId = '';
      renderPeerList();
      if (ok) {
        showToast?.('Lernstand direkt ans Gerät gesendet! Bitte dort bestätigen.');
      } else {
        showToast?.(`Senden fehlgeschlagen: ${msg || 'Gerät nicht erreichbar'}`);
      }
    };

    window.__onQuickShareReceived = (fromName, snapshotJson) => {
      try {
        const parsed = JSON.parse(snapshotJson);
        if (!parsed || typeof parsed !== 'object') return;
        pendingIncoming = {
          fromName: fromName || 'Anderes Gerät',
          parsed,
          summary: summarizeSnapshot(parsed),
        };
        showIncomingPrompt();
      } catch {
        showToast?.('Empfangene Quick-Share-Daten waren ungültig.');
      }
    };

    // Start listening automatically while the Android app is open so both devices see each other immediately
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
  };
}
