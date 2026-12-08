/**
 * ux-assistant.js — Live-Diktat, Triple-Tap Screenshot-KI-Chat (Vision) & Auto-Migration (V2.3.2)
 *
 * 1. Live-Diktat: Erkennt das zuletzt fokussierte <input> / <textarea> und diktiert Sprache
 *    per SpeechRecognition direkt an der Cursor-Position hinein.
 * 2. Triple-Tap Hintergrund-Screenshot + Kontext-KI-Chat:
 *    - 3× schnelles Tippen irgendwo in der App erstellt im Hintergrund sofort einen Screenshot
 *      (nativ via PixelCopy auf Android oder Canvas-Snapshot im Browser), öffnet das Chatfenster
 *      mit Vorschau und schickt Bild + sichtbaren Inhalt direkt an Gemini / OpenAI / Claude.
 * 3. Auto-Migration bei Updates („Jetzt aktualisieren“).
 */

import {
  geminiGenerateContent,
  geminiStreamText,
  GEMINI_TEXT_MODELS,
  GEMINI_FAST_TEXT_MODELS,
} from './gemini-client.js';

export const APP_VERSION = 'v2.4.0';
const AUTO_MIGRATION_KEY = 'vocabeln_pending_update_migration_v1';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isCopyrightRefusalReply(text = '', finishReason = '') {
  const fr = String(finishReason || '').toUpperCase();
  if (fr === 'RECITATION' || fr === 'PROHIBITED_CONTENT' || fr === 'BLOCKLIST') return true;
  return /i\s+cannot\s+(reproduce|transcribe|provide|recite|output)|copyright(?:ed)?|urheberrecht|unable\s+to\s+(?:reproduce|transcribe|copy)|cannot\s+copy\s+verbatim/i.test(
    String(text || '')
  );
}

/**
 * Pure triple-tap detector (exportable & unit-testable):
 * Triggers once when 3 taps occur within maxWindowMs & maxDistancePx, respecting cooldownMs.
 */
export function createTripleTapDetector({
  maxWindowMs = 600,
  maxDistancePx = 150,
  cooldownMs = 1200,
  onTrigger,
} = {}) {
  let taps = [];
  let lastTriggerMs = -Infinity;

  function reset() {
    taps = [];
  }

  function recordTap(x = 0, y = 0, nowMs = Date.now()) {
    if (nowMs - lastTriggerMs < cooldownMs) {
      return false;
    }
    taps = taps.filter((t) => nowMs - t.ts <= maxWindowMs);
    if (taps.length > 0) {
      const prev = taps[taps.length - 1];
      if (Math.hypot(x - prev.x, y - prev.y) > maxDistancePx) {
        taps = [];
      }
    }
    taps.push({ x, y, ts: nowMs });
    if (taps.length >= 3) {
      lastTriggerMs = nowMs;
      taps = [];
      onTrigger?.({ x, y, timestamp: nowMs });
      return true;
    }
    return false;
  }

  return { recordTap, reset };
}

function extractVisibleScreenText() {
  if (typeof document === 'undefined' || !document.body) return '';
  try {
    const activeTabEl = document.querySelector('.tab-panel:not(.hidden)') || document.querySelector('main') || document.body;
    const clone = activeTabEl.cloneNode(true);
    clone.querySelectorAll?.('#ux-ai-chat-drawer, script, style, .hidden').forEach((n) => n.remove());
    const text = (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').trim();
    return text.slice(0, 1800);
  } catch {
    return '';
  }
}

function captureDomViewportToDataUrl(visibleText = '') {
  if (typeof document === 'undefined' || typeof window === 'undefined') return '';
  try {
    const vw = Math.max(320, Math.min(960, window.innerWidth || 420));
    const vh = Math.max(480, Math.min(1400, window.innerHeight || 760));
    const canvas = document.createElement('canvas');
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    const isDark = (document.documentElement?.getAttribute('data-theme') || 'dark') !== 'light';
    ctx.fillStyle = isDark ? '#0b1120' : '#f4f6fb';
    ctx.fillRect(0, 0, vw, vh);

    // Draw visible images/canvases (e.g., book photos / rendered PDF pages) within viewport
    const mediaEls = Array.from(document.querySelectorAll('img, canvas')).filter((el) => {
      if (el.closest('#ux-ai-chat-drawer')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 20 && r.height > 20 && r.bottom > 0 && r.top < vh;
    });

    const scaleX = vw / (window.innerWidth || vw);
    const scaleY = vh / (window.innerHeight || vh);

    for (const el of mediaEls.slice(0, 6)) {
      try {
        const r = el.getBoundingClientRect();
        ctx.drawImage(el, r.left * scaleX, r.top * scaleY, r.width * scaleX, r.height * scaleY);
      } catch {
        // skip tainted external images
      }
    }

    // Overlay compact text blocks from visible UI for readability in browser-only fallback
    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 255, 255, 0.85)';
    const textCardY = mediaEls.length ? Math.round(vh * 0.48) : 24;
    ctx.fillRect(18, textCardY, vw - 36, vh - textCardY - 24);
    ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
    ctx.font = '15px sans-serif';

    const words = String(visibleText || 'Vocabeln V2').split(/\s+/);
    let line = '';
    let y = textCardY + 28;
    const maxW = vw - 68;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW) {
        ctx.fillText(line, 34, y);
        line = w;
        y += 22;
        if (y > vh - 36) break;
      } else {
        line = test;
      }
    }
    if (line && y <= vh - 36) ctx.fillText(line, 34, y);

    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return '';
  }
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
    title: `Vocabeln ${APP_VERSION}`,
    summary: 'Aktuelle Lernsession (Englisch & Französisch)',
  };
  let lastFocusedInput = null;
  let recognition = null;
  let isDictating = false;
  let chatHistory = [];
  let chatOpen = false;
  let pendingScreenshot = null; // { dataUrl, visibleText, capturedAt }
  let isSending = false;

  async function captureCurrentScreenScreenshot() {
    const drawer = typeof document !== 'undefined' ? document.getElementById('ux-ai-chat-drawer') : null;
    const wasVisible = drawer && !drawer.classList.contains('hidden');
    if (wasVisible) {
      drawer.classList.add('hidden');
      await new Promise((r) => setTimeout(r, 60));
    }

    let dataUrl = '';
    try {
      if (typeof window !== 'undefined' && typeof window.AndroidScreen?.captureViewport === 'function') {
        const nativeShot = window.AndroidScreen.captureViewport();
        if (nativeShot && nativeShot.startsWith('data:image/')) {
          dataUrl = nativeShot;
        }
      }
    } catch {
      // fall back to DOM canvas capture
    }

    const visibleText = extractVisibleScreenText();
    if (!dataUrl) {
      dataUrl = captureDomViewportToDataUrl(visibleText);
    }

    if (wasVisible && chatOpen && drawer) {
      drawer.classList.remove('hidden');
    }

    return {
      dataUrl,
      visibleText,
      capturedAt: Date.now(),
    };
  }

  function openChatTextOnly() {
    chatOpen = true;
    renderChatDrawer();
    const inp = document.getElementById('ux-chat-input');
    inp?.focus();
  }

  async function openChatWithAutoScreenshot() {
    showToast?.('Screenshot wird aufgenommen…');
    pendingScreenshot = await captureCurrentScreenScreenshot();
    chatOpen = true;
    renderChatDrawer();
    const inp = document.getElementById('ux-chat-input');
    inp?.focus();
  }

  const tripleTapDetector = createTripleTapDetector({
    maxWindowMs: 950,
    maxDistancePx: 180,
    cooldownMs: 1100,
    onTrigger: () => {
      openChatTextOnly();
    },
  });

  // Track focused inputs for Live-Diktat AND listen globally for 3x rapid taps anywhere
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

    let pointerDown = null;
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button && e.button > 0) return;
        pointerDown = { x: e.clientX, y: e.clientY };
      },
      { passive: true }
    );
    document.addEventListener(
      'pointerup',
      (e) => {
        if (e.button && e.button > 0) return;
        if (pointerDown) {
          const moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
          pointerDown = null;
          if (moved > 36) return;
        }
        const target = e.target;
        if (target?.closest?.('#ux-ai-chat-drawer')) return;
        if (target?.closest?.('button, a, label, input, textarea, select, [contenteditable="true"], .flip-card, #card-front, #card-back')) return;
        tripleTapDetector.recordTap(e.clientX, e.clientY, Date.now());
      },
      { passive: true }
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

  function toggleLiveDictation(forcedTarget = null) {
    if (forcedTarget) lastFocusedInput = forcedTarget;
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
    if (!clean || isSending) return;

    const attachedShot = pendingScreenshot;
    pendingScreenshot = null;
    chatHistory.push({
      role: 'user',
      text: clean,
      screenshotUrl: attachedShot?.dataUrl || '',
    });
    isSending = true;
    renderChatDrawer();

    const settings = getSettings?.() || {};
    const visibleText = attachedShot?.visibleText || extractVisibleScreenText();
    const sysPrompt = `Du bist ein präziser, freundlicher Sprach-Coach in Vocabeln ${APP_VERSION} (privates Selbststudium).
Aktueller App-Kontext des Nutzers:
- Bereich: ${activeContext.title}
- Kontextnotiz: ${activeContext.summary}
${visibleText ? `- Sichtbarer Bildschirminhalt: ${visibleText}` : ''}
Wenn ein Screenshot beigefügt ist, beziehe dich konkret auf die sichtbare Stelle im Bild und beantworte die Frage klar und kompakt auf Deutsch.`;

    const fullTextPrompt = `${sysPrompt}\n\nFrage des Nutzers: ${clean}`;
    const shotDataUrl = attachedShot?.dataUrl || '';
    const shotB64 = shotDataUrl ? shotDataUrl.replace(/^data:image\/[a-zA-Z+]+;base64,/, '') : '';
    const shotMime = (shotDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/) || [])[1] || 'image/jpeg';

    let reply = '';
    let lastError = '';
    let streamingText = '';
    try {
      if (settings.geminiApiKey?.trim()) {
        const callGemini = async (withImage) => {
          const parts = [{ text: fullTextPrompt }];
          if (withImage && shotB64) parts.push({ inline_data: { mime_type: shotMime, data: shotB64 } });
          if (!withImage) {
            const res = await geminiStreamText({
              apiKey: settings.geminiApiKey,
              model: GEMINI_FAST_TEXT_MODELS[0],
              fallbackModels: GEMINI_FAST_TEXT_MODELS.slice(1),
              body: { contents: [{ role: 'user', parts }] },
              timeoutMs: 18000,
              onChunk: (partial) => {
                streamingText = partial;
                const liveEl = document.getElementById('ux-chat-streaming-bubble');
                if (liveEl) {
                  liveEl.innerHTML = formatChatMarkdown(streamingText);
                  const msgBox = document.getElementById('ux-chat-messages');
                  if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;
                }
              },
            });
            if (!res.ok) return { ok: false, error: res.error || 'Gemini-Fehler' };
            const text = res.text || '';
            const refused = isCopyrightRefusalReply(text, res.finishReason || '');
            return { ok: Boolean(text.trim()) && !refused, refused, text, error: refused ? 'Inhaltsfilter' : '' };
          }
          const res = await geminiGenerateContent({
            apiKey: settings.geminiApiKey,
            model: GEMINI_TEXT_MODELS[0],
            fallbackModels: GEMINI_TEXT_MODELS.slice(1),
            body: { contents: [{ role: 'user', parts }] },
            timeoutMs: 22000,
          });
          if (!res.ok) return { ok: false, error: res.error || 'Gemini-Fehler' };
          const text = res.text || '';
          const refused = isCopyrightRefusalReply(text, res.finishReason || '');
          return { ok: Boolean(text.trim()) && !refused, refused, text, error: refused ? 'Inhaltsfilter' : '' };
        };

        let gRes = await callGemini(Boolean(shotB64));
        if (!gRes.ok && shotB64) {
          gRes = await callGemini(false);
        }
        if (gRes.ok) reply = gRes.text;
        else if (gRes.error) lastError = gRes.error;
      }

      if (!reply && settings.openaiApiKey?.trim()) {
        const content = [{ type: 'text', text: fullTextPrompt }];
        if (shotDataUrl) content.push({ type: 'image_url', image_url: { url: shotDataUrl, detail: 'high' } });
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [{ role: 'user', content }],
          }),
        });
        if (res.ok) {
          const j = await res.json();
          const txt = j?.choices?.[0]?.message?.content || '';
          if (!isCopyrightRefusalReply(txt, j?.choices?.[0]?.finish_reason || '')) {
            reply = txt;
          }
        }
      }

      if (!reply && settings.anthropicApiKey?.trim()) {
        const content = [];
        if (shotB64) {
          content.push({
            type: 'image',
            source: { type: 'base64', media_type: shotMime === 'image/jpg' ? 'image/jpeg' : shotMime, data: shotB64 },
          });
        }
        content.push({ type: 'text', text: fullTextPrompt });
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': settings.anthropicApiKey.trim(),
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'claude-3-5-haiku-latest',
            max_tokens: 1200,
            messages: [{ role: 'user', content }],
          }),
        });
        if (res.ok) {
          const j = await res.json();
          const txt = j?.content?.[0]?.text || '';
          if (!isCopyrightRefusalReply(txt, j?.stop_reason || '')) {
            reply = txt;
          }
        }
      }
    } catch (err) {
      lastError = err?.message || 'Netzwerkfehler';
      reply = '';
    }

    if (!reply) {
      const hasKey = Boolean(settings.geminiApiKey?.trim() || settings.openaiApiKey?.trim() || settings.anthropicApiKey?.trim());
      reply = hasKey
        ? `Kontext erkannt (${activeContext.title}): Keine KI-Antwort erhalten${lastError ? ` (${lastError})` : ''} — bitte Key in Einstellungen prüfen oder kurz erneut versuchen.`
        : `Kontext erfasst (${activeContext.title}):\n${(visibleText || activeContext.summary).slice(
            0,
            240
          )}\n\nTipp: Hinterlege deinen Gemini-, OpenAI- oder Claude-Key in Einstellungen für direkte Antworten.`;
    }

    isSending = false;
    chatHistory.push({ role: 'assistant', text: reply });
    renderChatDrawer();
  }

  function formatChatMarkdown(rawText) {
    const escaped = escapeHtml(String(rawText || ''));
    const formatInline = (line) =>
      line
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');

    const blocks = escaped.split(/\n{2,}/);
    return blocks
      .map((block) => {
        const lines = block.split('\n').map((l) => l.trimEnd());
        const isList = lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l));
        if (isList) {
          const items = lines
            .map((l) => l.replace(/^\s*([-*•]|\d+\.)\s+/, ''))
            .map((l) => `<li>${formatInline(l)}</li>`)
            .join('');
          return `<ul class="ux-md-list">${items}</ul>`;
        }
        const formatted = lines
          .map((l) => {
            if (/^#{1,3}\s+/.test(l)) {
              return `<div class="ux-md-h">${formatInline(l.replace(/^#{1,3}\s+/, ''))}</div>`;
            }
            if (/^\s*[-*•]\s+/.test(l)) {
              return `<div class="ux-md-bullet">• ${formatInline(l.replace(/^\s*[-*•]\s+/, ''))}</div>`;
            }
            return formatInline(l);
          })
          .join('<br/>');
        return `<p class="ux-md-p">${formatted}</p>`;
      })
      .join('');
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
        <div style="display:flex;gap:0.35rem;align-items:center;">
          <button type="button" class="glass-icon-btn" id="ux-chat-shot-btn" title="Screenshot optional anhängen" aria-label="Screenshot aufnehmen"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></button>
          <button type="button" class="glass-icon-btn" id="ux-chat-close-btn">✕</button>
        </div>
      </div>
      ${
        pendingScreenshot?.dataUrl
          ? `
        <div class="ux-shot-strip">
          <img class="ux-shot-thumb" id="ux-shot-thumb-preview" src="${pendingScreenshot.dataUrl}" alt="Erfasster Screenshot" title="Screenshot vergrößern / speichern" />
          <div style="flex:1;min-width:0;">
            <div style="font-size:0.78rem;font-weight:700;">Screenshot angehängt</div>
            <div class="clean-word-meta">Wird mit der nächsten Frage gesendet</div>
          </div>
          <button type="button" class="glass-icon-btn" id="ux-chat-resnap-btn" title="Neu aufnehmen">↻</button>
          <button type="button" class="glass-icon-btn" id="ux-chat-clear-shot-btn" title="Screenshot entfernen">✕</button>
        </div>
      `
          : ''
      }
      <div class="ux-chat-messages" id="ux-chat-messages">
        ${
          chatHistory.length === 0
            ? `<div class="ux-chat-msg assistant">Ich sehe deinen aktuellen Lernbereich (<strong>${escapeHtml(
                activeContext.title
              )}</strong>).<br/><small><strong>3× schnell tippen</strong> öffnet den Chat sofort als Text-Chat. Über das Kamera-Symbol oben kannst du bei Bedarf einen Screenshot anhängen.</small></div>`
            : chatHistory
                .map(
                  (m) => `
              <div class="ux-chat-msg ${m.role}">
                ${m.screenshotUrl ? `<img class="ux-chat-msg-shot" src="${m.screenshotUrl}" alt="Screenshot" />` : ''}
                <div class="ux-md-body">${m.role === 'assistant' ? formatChatMarkdown(m.text) : escapeHtml(m.text).replace(/\n/g, '<br/>')}</div>
              </div>`
                )
                .join('')
        }
        ${isSending ? `<div class="ux-chat-msg assistant ux-chat-typing"><div class="ux-md-body" id="ux-chat-streaming-bubble">Antwort wird generiert…</div></div>` : ''}
      </div>
      <div class="ux-quick-chips">
        <button type="button" class="ux-quick-chip" data-q="Erkläre mir diese Stelle einfach.">Erklären</button>
        <button type="button" class="ux-quick-chip" data-q="Übersetze den sichtbaren Inhalt kurz ins Deutsche.">Übersetzen</button>
        <button type="button" class="ux-quick-chip" data-q="Nenne die 5 wichtigsten schwierigen Vokabeln aus diesem Bereich.">Vokabeln</button>
      </div>
      <form class="ux-chat-form" id="ux-chat-form">
        <button type="button" class="glass-icon-btn" id="ux-chat-mic-btn" title="Frage einsprechen" aria-label="Frage einsprechen"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/></svg></button>
        <input type="text" id="ux-chat-input" placeholder="Frage zum Bild / zur Stelle…" autocomplete="off" />
        <button type="submit" class="btn btn-primary btn-sm" ${isSending ? 'disabled' : ''}>Senden</button>
      </form>
    `;

    drawer.querySelector('#ux-chat-close-btn')?.addEventListener('click', () => {
      chatOpen = false;
      renderChatDrawer();
    });
    drawer.querySelector('#ux-chat-shot-btn')?.addEventListener('click', () => openChatWithAutoScreenshot());
    drawer.querySelector('#ux-chat-resnap-btn')?.addEventListener('click', () => openChatWithAutoScreenshot());
    drawer.querySelector('#ux-chat-clear-shot-btn')?.addEventListener('click', () => {
      pendingScreenshot = null;
      renderChatDrawer();
    });
    drawer.querySelector('#ux-shot-thumb-preview')?.addEventListener('click', () => {
      if (!pendingScreenshot?.dataUrl) return;
      const a = document.createElement('a');
      a.href = pendingScreenshot.dataUrl;
      a.download = `vocabeln-screenshot-${Date.now()}.jpg`;
      a.click();
    });
    drawer.querySelector('#ux-chat-mic-btn')?.addEventListener('click', () => {
      const inp = drawer.querySelector('#ux-chat-input');
      if (inp) toggleLiveDictation(inp);
    });
    drawer.querySelectorAll('.ux-quick-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const q = chip.dataset.q;
        if (q) askContextualAi(q);
      });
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

  async function performSafeUpdateAndMigrate() {
    try {
      showToast?.('Sichere Lernstand & bereinige alte Caches…');
      const snap = collectFullSnapshot();
      const migrationPayload = JSON.stringify({ version: APP_VERSION, savedAt: Date.now(), snapshot: snap });
      try {
        sessionStorage.setItem(AUTO_MIGRATION_KEY, migrationPayload);
      } catch {
        // ignore quota errors on sessionStorage
      }
      try {
        localStorage.setItem(AUTO_MIGRATION_KEY, migrationPayload);
      } catch {
        // ignore quota errors on localStorage
      }
      await saveLearningState?.({ silent: true, downloadInBrowser: false });

      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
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
      let raw = null;
      try {
        raw = sessionStorage.getItem(AUTO_MIGRATION_KEY);
      } catch {
        raw = null;
      }
      if (!raw) {
        try {
          raw = localStorage.getItem(AUTO_MIGRATION_KEY);
        } catch {
          raw = null;
        }
      }
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      try {
        sessionStorage.removeItem(AUTO_MIGRATION_KEY);
      } catch {
        // ignore
      }
      try {
        localStorage.removeItem(AUTO_MIGRATION_KEY);
      } catch {
        // ignore
      }
      if (parsed?.snapshot) {
        applyFullSnapshot(parsed.snapshot, `Auto-Migration (${APP_VERSION})`);
        showToast?.(`App auf ${APP_VERSION} aktualisiert — Lernstand nahtlos wiederhergestellt.`);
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
    openChatWithAutoScreenshot,
    performSafeUpdateAndMigrate,
    completePendingMigrationAfterReload,
  };
}
