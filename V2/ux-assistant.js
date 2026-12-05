/**
 * ux-assistant.js — Live-Diktat ins aktive Eingabefeld, Kontext-KI-Chat & Auto-Migration Update-Manager (V2.3)
 *
 * 1. Live-Diktat: Erkennt das zuletzt fokussierte <input> / <textarea> und diktiert Sprache
 *    per SpeechRecognition direkt an der Cursor-Position hinein.
 * 2. Kontext-KI-Chat: Kennt automatisch die aktuell bearbeitete Frage / Buchseite / Vokabel
 *    über `setActiveLearningContext(...)` und beantwortet Rückfragen sofort (Gemini/OpenAI oder Offline-Coach).
 * 3. Auto-Migration bei Updates („Jetzt aktualisieren“):
 *    - Sichert den kompletten Lernstand (inkl. Downloads-Backup & Migrations-Snapshot)
 *    - Löscht veraltete Service-Worker-Caches & veraltete Backup-Reste
 *    - Lädt die App sauber neu und stellt den Lernstand sofort wieder her!
 */

export const APP_VERSION = 'v2.3.0';
const AUTO_MIGRATION_KEY = 'vocabeln_pending_update_migration_v1';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createUxAssistantController({
  getSettings,
  collectFullSnapshot,
  applyFullSnapshot,
  saveLearningState,
  showToast,
}) {
  let activeContext = {
    type: 'general',
    title: 'Vocabeln V2.3',
    summary: 'Aktuelle Lernsession (Englisch & Französisch)',
  };
  let lastFocusedInput = null;
  let recognition = null;
  let isDictating = false;
  let chatHistory = [];
  let chatOpen = false;

  // Track the most recently focused text input / textarea globally for Live-Diktat!
  if (typeof document !== 'undefined') {
    document.addEventListener(
      'focusin',
      (e) => {
        const el = e.target;
        if (!el) return;
        const isEditable =
          el.tagName === 'TEXTAREA' ||
          (el.tagName === 'INPUT' &&
            ['text', 'search', 'email', 'url', ''].includes((el.type || '').toLowerCase()));
        if (isEditable && !el.readOnly && !el.disabled) {
          lastFocusedInput = el;
        }
      },
      true
    );
  }

  function setActiveLearningContext(ctx) {
    if (ctx && typeof ctx === 'object') {
      activeContext = { ...activeContext, ...ctx };
      const ctxBadge = document.getElementById('ux-chat-context-badge');
      if (ctxBadge) ctxBadge.textContent = `Kontext: ${activeContext.title}`;
    }
  }

  function insertTextIntoActiveInput(text) {
    const target = lastFocusedInput && document.contains(lastFocusedInput) ? lastFocusedInput : document.activeElement;
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA')) {
      showToast?.('Bitte zuerst in ein Textfeld tippen, dann diktieren.');
      return;
    }
    const start = typeof target.selectionStart === 'number' ? target.selectionStart : target.value.length;
    const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : target.value.length;
    const prefix = start > 0 && !/\s$/.test(target.value.slice(0, start)) ? ' ' : '';
    const nextVal = target.value.slice(0, start) + prefix + text + target.value.slice(end);
    target.value = nextVal;
    const nextCursor = start + prefix.length + text.length;
    try {
      target.focus();
      target.setSelectionRange(nextCursor, nextCursor);
    } catch {
      // ignore
    }
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function toggleLiveDictation() {
    const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SpeechRec) {
      showToast?.('Spracherkennung wird in diesem Browser/WebView nicht unterstützt.');
      return;
    }
    const btn = document.getElementById('live-dictation-btn');
    if (isDictating && recognition) {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      isDictating = false;
      btn?.classList.remove('active');
      return;
    }

    try {
      recognition = new SpeechRec();
      recognition.lang = 'de-DE';
      recognition.continuous = false;
      recognition.interimResults = false;
      isDictating = true;
      btn?.classList.add('active');
      showToast?.('Live-Diktat aktiv — sprich jetzt…');

      recognition.onresult = (event) => {
        const transcript = Array.from(event.results || [])
          .map((r) => r[0]?.transcript || '')
          .join(' ')
          .trim();
        if (transcript) {
          insertTextIntoActiveInput(transcript);
          showToast?.(`Diktiert: „${transcript.slice(0, 48)}“`);
        }
      };
      recognition.onerror = () => {
        isDictating = false;
        btn?.classList.remove('active');
      };
      recognition.onend = () => {
        isDictating = false;
        btn?.classList.remove('active');
      };
      recognition.start();
    } catch (err) {
      isDictating = false;
      btn?.classList.remove('active');
      showToast?.(`Diktat-Fehler: ${err.message}`);
    }
  }

  async function askContextualAi(userMsg) {
    const clean = String(userMsg || '').trim();
    if (!clean) return;
    chatHistory.push({ role: 'user', text: clean });
    renderChatDrawer();

    const settings = getSettings?.() || {};
    const sysPrompt = `Du bist ein präziser, freundlicher Sprach-Coach in Vocabeln ${APP_VERSION}.
Aktueller App-Kontext des Nutzers:
- Bereich: ${activeContext.title}
- Inhalt/Frage: ${activeContext.summary}
Antworte kurz, konkret und hilfreich auf Deutsch (mit Beispielen in EN/FR falls passend).`;

    let reply = '';
    try {
      if (settings.geminiApiKey?.trim()) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: `${sysPrompt}\n\nFrage des Nutzers: ${clean}` }] }],
            }),
          }
        );
        if (res.ok) {
          const j = await res.json();
          reply = j?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        }
      } else if (settings.openaiApiKey?.trim()) {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [
              { role: 'system', content: sysPrompt },
              { role: 'user', content: clean },
            ],
          }),
        });
        if (res.ok) {
          const j = await res.json();
          reply = j?.choices?.[0]?.message?.content || '';
        }
      }
    } catch {
      reply = '';
    }

    if (!reply) {
      reply = `Kontext erkannt (${activeContext.title}):\n${activeContext.summary.slice(0, 220)}\n\nTipp: Hinterlege optional deinen Gemini- oder OpenAI-Key unter Einstellungen, um direkte KI-Antworten im Chat zu erhalten — oder nutze im Buch-Reader den 1-Klick-Prompt für externes ChatGPT/Gemini.`;
    }

    chatHistory.push({ role: 'assistant', text: reply });
    renderChatDrawer();
  }

  function renderChatDrawer() {
    let drawer = document.getElementById('ux-ai-chat-drawer');
    if (!drawer) {
      drawer = document.createElement('div');
      drawer.id = 'ux-ai-chat-drawer';
      drawer.className = 'ux-chat-drawer hidden';
      document.body.appendChild(drawer);
    }
    drawer.classList.toggle('hidden', !chatOpen);
    if (!chatOpen) return;

    drawer.innerHTML = `
      <div class="ux-chat-head">
        <div>
          <strong>KI-Lernassistent</strong>
          <div class="clean-word-meta" id="ux-chat-context-badge">Kontext: ${escapeHtml(activeContext.title)}</div>
        </div>
        <button type="button" class="glass-icon-btn" id="ux-chat-close-btn">✕</button>
      </div>
      <div class="ux-chat-messages" id="ux-chat-messages">
        ${
          chatHistory.length === 0
            ? `<div class="ux-chat-msg assistant">Ich sehe automatisch deine aktuelle Frage / Buchseite (<strong>${escapeHtml(activeContext.title)}</strong>). Frag mich nach Nuancen, Grammatik oder einer Eselsbrücke!</div>`
            : chatHistory
                .map((m) => `<div class="ux-chat-msg ${m.role}">${escapeHtml(m.text).replace(/\n/g, '<br/>')}</div>`)
                .join('')
        }
      </div>
      <form class="ux-chat-form" id="ux-chat-form">
        <input type="text" id="ux-chat-input" placeholder="Frage zur aktuellen Stelle stellen…" autocomplete="off" />
        <button type="submit" class="btn btn-primary btn-sm">Senden</button>
      </form>
    `;

    drawer.querySelector('#ux-chat-close-btn')?.addEventListener('click', () => {
      chatOpen = false;
      renderChatDrawer();
    });
    drawer.querySelector('#ux-chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = drawer.querySelector('#ux-chat-input');
      const val = inp?.value || '';
      if (val.trim()) {
        inp.value = '';
        askContextualAi(val);
      }
    });
    const msgBox = drawer.querySelector('#ux-chat-messages');
    if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;
  }

  function toggleChatDrawer() {
    chatOpen = !chatOpen;
    renderChatDrawer();
  }

  /**
   * Auto-Migration Update Flow („Jetzt aktualisieren“):
   * 1. Auto-saves full learning snapshot into sessionStorage + Downloads/Vocabeln_Lernstand.json
   * 2. Deletes stale Service Worker caches & outdated local backup copies
   * 3. Reloads cleanly and restores the snapshot automatically on boot!
   */
  async function performSafeUpdateAndMigrate() {
    try {
      showToast?.('Sichere Lernstand & bereinige alte Caches…');
      const snap = collectFullSnapshot();
      sessionStorage.setItem(AUTO_MIGRATION_KEY, JSON.stringify({ version: APP_VERSION, savedAt: Date.now(), snapshot: snap }));
      await saveLearningState?.({ silent: true, downloadInBrowser: false });

      // Remove outdated Service Worker caches & stale legacy keys
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
      // Clean stale legacy copy keys while preserving active keys
      for (const k of Object.keys(localStorage)) {
        if (/backup_old|stale_copy|_v0$/.test(k)) {
          localStorage.removeItem(k);
        }
      }

      const url = new URL(window.location.href);
      url.searchParams.set('updated', String(Date.now()));
      window.location.replace(url.toString());
    } catch (err) {
      showToast?.(`Update-Fehler: ${err.message}`);
    }
  }

  function completePendingMigrationAfterReload() {
    try {
      const raw = sessionStorage.getItem(AUTO_MIGRATION_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      sessionStorage.removeItem(AUTO_MIGRATION_KEY);
      if (parsed?.snapshot) {
        applyFullSnapshot(parsed.snapshot, `Auto-Migration (${APP_VERSION})`);
        showToast?.(`App auf ${APP_VERSION} aktualisiert — Lernstand nahtlos wiederhergestellt!`);
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }

  return {
    APP_VERSION,
    setActiveLearningContext,
    toggleLiveDictation,
    toggleChatDrawer,
    performSafeUpdateAndMigrate,
    completePendingMigrationAfterReload,
  };
}
