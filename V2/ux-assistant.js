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
  normalizeApiKey,
  isAqAuthKey,
  GEMINI_TEXT_MODELS,
  GEMINI_FAST_TEXT_MODELS,
  GEMINI_LIVE_MODELS,
  GEMINI_LIVE_VOICES,
} from './gemini-client.js';
import { getSelectedVoiceId } from './audio-engine.js';

export const APP_VERSION = 'v2.4.0';
const AUTO_MIGRATION_KEY = 'vocabeln_pending_update_migration_v1';

export function downsampleFloat32ToInt16Pcm(float32Samples, inputSampleRate = 16000, targetSampleRate = 16000) {
  if (!float32Samples || !float32Samples.length) return new Int16Array(0);
  const srcRate = Number(inputSampleRate) > 0 ? Number(inputSampleRate) : targetSampleRate;
  const dstRate = Number(targetSampleRate) > 0 ? Number(targetSampleRate) : 16000;
  if (srcRate === dstRate) {
    const pcm = new Int16Array(float32Samples.length);
    for (let i = 0; i < float32Samples.length; i++) {
      const s = Math.max(-1, Math.min(1, float32Samples[i]));
      pcm[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return pcm;
  }
  const ratio = srcRate / dstRate;
  const outLength = Math.max(1, Math.round(float32Samples.length / ratio));
  const pcm = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(float32Samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) {
      sum += float32Samples[j];
    }
    const avg = sum / (end - start);
    const s = Math.max(-1, Math.min(1, avg));
    pcm[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return pcm;
}

export function encodePcm16Base64(int16Array) {
  if (!int16Array || !int16Array.length) return '';
  const bytes = new Uint8Array(int16Array.buffer, int16Array.byteOffset, int16Array.byteLength);
  if (typeof btoa === 'function') {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  return '';
}

export function decodePcm16Base64ToFloat32(base64Str) {
  const clean = String(base64Str || '').trim();
  if (!clean) return new Float32Array(0);
  let bytes;
  if (typeof atob === 'function') {
    const bin = atob(clean);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else if (typeof Buffer !== 'undefined') {
    bytes = new Uint8Array(Buffer.from(clean, 'base64'));
  } else {
    return new Float32Array(0);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = Math.floor(bytes.byteLength / 2);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return samples;
}

export function parseSampleRateFromMime(mimeType = '', fallback = 24000) {
  const m = String(mimeType || '').match(/rate=(\d{4,6})/i);
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) return parsed;
  }
  return fallback;
}

export function buildGeminiLiveSetupMessage({
  model = GEMINI_LIVE_MODELS[0],
  systemText = '',
  voiceName = 'Fenrir',
  includeTranscription = true,
} = {}) {
  const rawModel = String(model || GEMINI_LIVE_MODELS[0]).trim();
  const normalizedModel = rawModel.startsWith('models/') ? rawModel : `models/${rawModel}`;
  const normalizedVoice = GEMINI_LIVE_VOICES.includes(voiceName) ? voiceName : 'Fenrir';
  const setup = {
    model: normalizedModel,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: normalizedVoice,
          },
        },
      },
    },
    systemInstruction: {
      parts: [{ text: String(systemText || '') }],
    },
  };
  if (includeTranscription) {
    setup.inputAudioTranscription = {};
    setup.outputAudioTranscription = {};
  }
  return { setup };
}

export function buildGeminiLiveAudioChunkMessage(base64Pcm16, sampleRate = 16000) {
  const rate = Number(sampleRate) > 0 ? Math.round(Number(sampleRate)) : 16000;
  return {
    realtimeInput: {
      audio: {
        mimeType: `audio/pcm;rate=${rate}`,
        data: String(base64Pcm16 || ''),
      },
    },
  };
}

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
  maxWindowMs = 850,
  maxDistancePx = 180,
  cooldownMs = 1000,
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

export const AI_CUSTOM_CONTEXT_KEY = 'vocabeln_ai_custom_context_v1';

export function createUxAssistantController({
  getSettings,
  collectFullSnapshot,
  applyFullSnapshot,
  saveLearningState,
  getLearningVocabContext,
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
  let contextPanelOpen = false;
  let pendingScreenshot = null; // { dataUrl, visibleText, capturedAt }
  let isSending = false;

  // Gemini Live API WebSocket state
  let liveWs = null;
  let liveStatus = 'idle'; // 'idle' | 'connecting' | 'listening' | 'speaking' | 'error'
  let liveStatusNote = '';
  let liveMicStream = null;
  let liveAudioCtx = null;
  let liveMicSource = null;
  let liveMicWorkletNode = null;
  let liveProcessor = null;
  let liveSilentGain = null;
  let livePlayCtx = null;
  let liveNextPlayTime = 0;
  const liveActiveSources = new Set();
  let liveSetupComplete = false;
  let liveMuted = false;
  let liveUserStopped = false;
  let liveMicError = '';
  let liveActiveModel = '';
  let liveSetupTimer = null;
  let liveModelIndex = 0;
  let liveRetryNoTranscript = false;
  let liveUserTranscript = '';
  let liveModelTranscript = '';
  let liveSystemTextOverride = null;
  let liveOnEndCallback = null;
  let liveSessionUserTranscript = '';
  let liveSessionStartedAt = 0;
  let liveReplyTextFallback = '';
  let liveTurnHadInterrupted = false;

  function loadCustomContext() {
    try {
      return localStorage.getItem(AI_CUSTOM_CONTEXT_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveCustomContext(text) {
    try {
      const clean = String(text || '').trim();
      if (clean) localStorage.setItem(AI_CUSTOM_CONTEXT_KEY, clean);
      else localStorage.removeItem(AI_CUSTOM_CONTEXT_KEY);
    } catch {
      // ignore storage errors
    }
  }

  function getActiveVocabLines() {
    try {
      const items = typeof getLearningVocabContext === 'function' ? getLearningVocabContext() || [] : [];
      return items
        .slice(0, 28)
        .map((v) => {
          const lang = v.language === 'fr' ? 'FR' : 'EN';
          const lvl = v.level ? ` [${v.level}]` : '';
          const tag = v.tag ? ` (${v.tag})` : '';
          return `- [${lang}${lvl}] ${v.word} = ${v.translation || ''}${tag}`;
        });
    } catch {
      return [];
    }
  }

  function buildCombinedContextBlock(visibleText = '') {
    const customCtx = loadCustomContext();
    const vocabLines = getActiveVocabLines();
    const parts = [
      `Du bist ein präziser, freundlicher Sprach-Coach in Vocabeln ${APP_VERSION} (privates Selbststudium).`,
      `Aktueller App-Kontext des Nutzers:\n- Bereich: ${activeContext.title}\n- Kontextnotiz: ${activeContext.summary}`,
    ];
    if (customCtx) {
      parts.push(`Eigenes Kontextfenster des Nutzers:\n${customCtx}`);
    }
    if (vocabLines.length > 0) {
      parts.push(`Gerade zu lernende Vokabeln des Nutzers:\n${vocabLines.join('\n')}`);
    }
    if (visibleText) {
      parts.push(`Sichtbarer Bildschirminhalt: ${visibleText}`);
    }
    parts.push('Antworte klar, hilfreich und kompakt auf Deutsch (bei Aussprache-/Übungsfragen mit Beispielen).');
    return parts.join('\n\n');
  }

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
        if (typeof e.button === 'number' && e.button > 0) return;
        pointerDown = { x: e.clientX, y: e.clientY };
      },
      { passive: true }
    );
    document.addEventListener(
      'pointerup',
      (e) => {
        if (typeof e.button === 'number' && e.button > 0) return;
        if (pointerDown) {
          const moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
          pointerDown = null;
          if (moved > 42) {
            tripleTapDetector.reset();
            return;
          }
        }
        const target = e.target;
        if (target?.closest?.('#ux-ai-chat-drawer')) return;
        if (target?.closest?.('button, a, label, input, textarea, select, [contenteditable="true"]')) {
          tripleTapDetector.reset();
          return;
        }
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
      recognition.onerror = (ev) => {
        isDictating = false;
        btn?.classList.remove('active');
        if (ev?.error && ev.error !== 'aborted') {
          showToast?.(`Diktat-Fehler: ${ev.error}`);
        }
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

    const isLiveConnected = liveStatus === 'listening' || liveStatus === 'speaking';
    if (liveWs && isLiveConnected && liveSetupComplete && liveWs.readyState === WebSocket.OPEN && !pendingScreenshot) {
      chatHistory.push({ role: 'user', text: clean, screenshotUrl: '' });
      renderChatDrawer();
      try {
        liveWs.send(
          JSON.stringify({
            realtimeInput: {
              text: clean,
            },
          })
        );
      } catch (err) {
        showToast?.(`Live-Senden fehlgeschlagen: ${err.message}`);
      }
      return;
    }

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
    const sysPrompt = `${buildCombinedContextBlock(visibleText)}${
      attachedShot?.dataUrl ? '\nWenn ein Screenshot beigefügt ist, beziehe dich konkret auf die sichtbare Stelle im Bild.' : ''
    }`;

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

  function clearLiveSetupTimer() {
    if (liveSetupTimer) {
      clearTimeout(liveSetupTimer);
      liveSetupTimer = null;
    }
  }

  function buildListeningNote() {
    const modelShort = liveActiveModel.replace(/^models\//, '') || 'Gemini Live';
    if (liveMicError) {
      return `Verbunden (${modelShort} · Nur Text · ${liveMicError})`;
    }
    if (liveMuted) {
      return `Verbunden (${modelShort} · Mikrofon stumm)`;
    }
    return 'Verbunden – ich höre zu';
  }

  function updateLiveStatusBarDom() {
    const bar = document.getElementById('ux-live-status-bar');
    if (!bar) return;
    bar.className = `ux-live-status-bar ${liveStatus}`;
    const lbl = document.getElementById('ux-live-status-label');
    if (lbl) lbl.textContent = liveStatusNote || '';
    const muteBtn = document.getElementById('ux-chat-live-mute-btn');
    if (muteBtn) {
      muteBtn.textContent = liveMuted ? 'Mikro an' : 'Stumm';
      muteBtn.classList.toggle('is-active', liveMuted);
    }
  }

  function flushLiveAudioPlayback() {
    for (const src of Array.from(liveActiveSources)) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore already-stopped sources
      }
    }
    liveActiveSources.clear();
    liveNextPlayTime = 0;
  }

  function cleanupLiveMediaAndWs() {
    clearLiveSetupTimer();
    flushLiveAudioPlayback();
    try {
      if (liveMicWorkletNode) {
        liveMicWorkletNode.port.onmessage = null;
        liveMicWorkletNode.disconnect();
        liveMicWorkletNode = null;
      }
    } catch {
      // ignore
    }
    try {
      if (liveProcessor) {
        liveProcessor.onaudioprocess = null;
        liveProcessor.disconnect();
        liveProcessor = null;
      }
    } catch {
      // ignore
    }
    try {
      if (liveMicSource) {
        liveMicSource.disconnect();
        liveMicSource = null;
      }
    } catch {
      // ignore
    }
    try {
      if (liveSilentGain) {
        liveSilentGain.disconnect();
        liveSilentGain = null;
      }
    } catch {
      // ignore
    }
    try {
      if (liveMicStream) {
        liveMicStream.getTracks().forEach((t) => t.stop());
        liveMicStream = null;
      }
    } catch {
      // ignore
    }
    try {
      if (liveAudioCtx && liveAudioCtx.state !== 'closed') {
        liveAudioCtx.close().catch(() => {});
      }
      liveAudioCtx = null;
    } catch {
      // ignore
    }
    const ws = liveWs;
    liveWs = null;
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'Client stopped');
        }
      } catch {
        // ignore
      }
    }
    liveSetupComplete = false;
  }

  function stopGeminiLiveSession({ silent = false, preserveError = false } = {}) {
    liveUserStopped = !preserveError;
    cleanupLiveMediaAndWs();
    if (!preserveError) {
      liveStatus = 'idle';
      liveStatusNote = '';
      liveMicError = '';
      liveMuted = false;
      liveActiveModel = '';
    }
    const endCb = liveOnEndCallback;
    const trailing = liveUserTranscript.trim();
    const transcript = trailing
      ? (liveSessionUserTranscript ? `${liveSessionUserTranscript} ${trailing}` : trailing)
      : liveSessionUserTranscript;
    const durationMs = liveSessionStartedAt ? Math.max(0, Date.now() - liveSessionStartedAt) : null;
    liveOnEndCallback = null;
    liveSystemTextOverride = null;
    liveSessionUserTranscript = '';
    liveUserTranscript = '';
    liveSessionStartedAt = 0;
    if (endCb) {
      try {
        endCb({ transcript, durationMs });
      } catch {
        /* Callback-Fehler dürfen den Live-Stopp nicht blockieren. */
      }
    }
    if (!silent) renderChatDrawer();
  }

  function startFocusedLiveDrill({ systemText = '', onEnd } = {}) {
    if (!(typeof systemText === 'string' && systemText.trim())) {
      showToast?.('Kein Fokus-Prompt für den Drill vorhanden.');
      return Promise.resolve(false);
    }
    if (liveStatus === 'connecting' || liveStatus === 'listening' || liveStatus === 'speaking') {
      stopGeminiLiveSession({ silent: true });
    }
    chatOpen = true;
    return startGeminiLiveSession({ systemText, onEnd });
  }

  function toggleLiveMute() {
    if (liveStatus !== 'listening' && liveStatus !== 'speaking') return;
    liveMuted = !liveMuted;
    try {
      if (liveMicStream) {
        liveMicStream.getAudioTracks().forEach((t) => {
          t.enabled = !liveMuted;
        });
      }
    } catch {
      // ignore
    }
    liveStatusNote = liveStatus === 'speaking' ? 'KI spricht…' : buildListeningNote();
    updateLiveStatusBarDom();
  }

  function playLivePcmChunk(base64Data, sampleRate = 24000) {
    try {
      const samples = decodePcm16Base64ToFloat32(base64Data);
      if (!samples.length) return;
      if (!livePlayCtx || livePlayCtx.state === 'closed') {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        try {
          livePlayCtx = new AudioCtx({ sampleRate });
        } catch {
          livePlayCtx = new AudioCtx();
        }
      }
      if (livePlayCtx.state === 'suspended') {
        livePlayCtx.resume().catch(() => {});
      }
      const buf = livePlayCtx.createBuffer(1, samples.length, sampleRate);
      buf.copyToChannel(samples, 0);
      const src = livePlayCtx.createBufferSource();
      src.buffer = buf;
      src.connect(livePlayCtx.destination);
      const startAt = Math.max(livePlayCtx.currentTime + 0.015, liveNextPlayTime);
      liveActiveSources.add(src);
      liveStatus = 'speaking';
      liveStatusNote = 'KI spricht…';
      updateLiveStatusBarDom();

      src.onended = () => {
        liveActiveSources.delete(src);
        if (liveActiveSources.size === 0 && liveWs && liveSetupComplete && !liveUserStopped) {
          liveStatus = 'listening';
          liveStatusNote = buildListeningNote();
          updateLiveStatusBarDom();
        }
      };
      src.start(startAt);
      liveNextPlayTime = startAt + buf.duration;
    } catch {
      // ignore single malformed audio chunk
    }
  }

  async function attachMicPipelineToAudioContext() {
    if (!liveMicStream || !liveAudioCtx || liveMicWorkletNode || liveProcessor) return;
    if (liveAudioCtx.state === 'suspended') {
      liveAudioCtx.resume().catch(() => {});
    }
    const captureRate = liveAudioCtx.sampleRate || 16000;
    const targetChunkSamples = 1600; // ~100ms at 16 kHz (matches Google Live API spec)
    let pendingSamples = [];

    const pushFloat32Samples = (float32Chunk) => {
      if (!liveWs || !liveSetupComplete || liveMuted || liveWs.readyState !== WebSocket.OPEN) {
        return;
      }
      const pcm = downsampleFloat32ToInt16Pcm(float32Chunk, captureRate, 16000);
      if (!pcm.length) return;
      for (let i = 0; i < pcm.length; i++) {
        pendingSamples.push(pcm[i]);
      }
      while (pendingSamples.length >= targetChunkSamples) {
        const slice = new Int16Array(pendingSamples.splice(0, targetChunkSamples));
        const b64 = encodePcm16Base64(slice);
        if (b64 && liveWs && liveWs.readyState === WebSocket.OPEN && liveSetupComplete) {
          try {
            liveWs.send(JSON.stringify(buildGeminiLiveAudioChunkMessage(b64, 16000)));
          } catch {
            // ignore closed frame error; onclose handles reporting
          }
        }
      }
    };

    try {
      liveMicSource = liveAudioCtx.createMediaStreamSource(liveMicStream);
      liveSilentGain = liveAudioCtx.createGain();
      liveSilentGain.gain.value = 0;

      // Prefer inline Blob AudioWorklet (zero external file path -> reliable in Android WebView)
      if (liveAudioCtx.audioWorklet && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function') {
        let blobUrl = '';
        try {
          const workletSrc = [
            'class VocabelnPcmWorklet extends AudioWorkletProcessor {',
            '  process(inputs) {',
            '    const ch = inputs?.[0]?.[0];',
            '    if (ch && ch.length) {',
            '      const copy = new Float32Array(ch.length);',
            '      copy.set(ch);',
            '      this.port.postMessage(copy.buffer, [copy.buffer]);',
            '    }',
            '    return true;',
            '  }',
            '}',
            "registerProcessor('vocabeln-pcm-capture', VocabelnPcmWorklet);",
          ].join('\n');
          blobUrl = URL.createObjectURL(new Blob([workletSrc], { type: 'application/javascript' }));
          await liveAudioCtx.audioWorklet.addModule(blobUrl);
          if (!liveAudioCtx || liveAudioCtx.state === 'closed' || liveUserStopped) return;
          const workletNode = new AudioWorkletNode(liveAudioCtx, 'vocabeln-pcm-capture');
          workletNode.port.onmessage = (ev) => {
            if (ev?.data) pushFloat32Samples(new Float32Array(ev.data));
          };
          liveMicWorkletNode = workletNode;
          liveMicSource.connect(workletNode);
          workletNode.connect(liveSilentGain);
          liveSilentGain.connect(liveAudioCtx.destination);
          return;
        } catch {
          // Fall back cleanly to ScriptProcessorNode below
        } finally {
          if (blobUrl) {
            try {
              URL.revokeObjectURL(blobUrl);
            } catch {
              // ignore
            }
          }
        }
      }

      if (typeof liveAudioCtx.createScriptProcessor === 'function') {
        liveProcessor = liveAudioCtx.createScriptProcessor(2048, 1, 1);
        liveProcessor.onaudioprocess = (ev) => {
          const input = ev.inputBuffer?.getChannelData?.(0);
          if (input) pushFloat32Samples(input);
        };
        liveMicSource.connect(liveProcessor);
        liveProcessor.connect(liveSilentGain);
        liveSilentGain.connect(liveAudioCtx.destination);
      }
    } catch (err) {
      liveMicError = `${err?.name || 'AudioPipeline'}: ${err?.message || 'Aufnahme fehlgeschlagen'}`;
      if (liveStatus === 'listening') {
        liveStatusNote = buildListeningNote();
        updateLiveStatusBarDom();
      }
    }
  }

  function openGeminiLiveWebSocketAttempt(apiKey) {
    if (liveUserStopped) return;
    clearLiveSetupTimer();

    const prevWs = liveWs;
    liveWs = null;
    if (prevWs) {
      try {
        prevWs.onopen = null;
        prevWs.onmessage = null;
        prevWs.onerror = null;
        prevWs.onclose = null;
        if (prevWs.readyState === WebSocket.OPEN || prevWs.readyState === WebSocket.CONNECTING) {
          prevWs.close(1000, 'Retry next model');
        }
      } catch {
        // ignore
      }
    }

    liveSetupComplete = false;
    liveActiveModel = GEMINI_LIVE_MODELS[liveModelIndex] || GEMINI_LIVE_MODELS[0];
    const shortModel = liveActiveModel.replace(/^models\//, '');
    liveStatus = 'connecting';
    liveStatusNote = liveModelIndex > 0 ? `Verbinde (${shortModel})…` : 'Verbinde…';
    renderChatDrawer();

    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
    const settings = getSettings?.() || {};
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      liveStatus = 'error';
      liveStatusNote = `WebSocket-Start fehlgeschlagen: ${err?.message || 'Unbekannter Fehler'}`;
      cleanupLiveMediaAndWs();
      renderChatDrawer();
      return;
    }

    liveWs = ws;
    let lastServerError = '';
    liveUserTranscript = '';
    liveModelTranscript = '';
    liveReplyTextFallback = '';
    liveTurnHadInterrupted = false;

    liveSetupTimer = setTimeout(() => {
      if (ws === liveWs && !liveSetupComplete && !liveUserStopped) {
        lastServerError = 'Setup-Timeout (keine setupComplete-Antwort vom Server)';
        try {
          ws.close(4000, 'Setup timeout');
        } catch {
          // ignore
        }
      }
    }, 10000);

    ws.onopen = () => {
      if (ws !== liveWs || liveUserStopped) return;
      const sysText = liveSystemTextOverride || buildCombinedContextBlock(extractVisibleScreenText());
      const preferredVoice =
        (typeof getSelectedVoiceId === 'function' ? getSelectedVoiceId() : '') ||
        settings.aiVoice ||
        'Fenrir';
      const setupPayload = buildGeminiLiveSetupMessage({
        model: liveActiveModel,
        systemText: sysText,
        voiceName: preferredVoice,
        includeTranscription: !liveRetryNoTranscript,
      });
      try {
        ws.send(JSON.stringify(setupPayload));
      } catch (err) {
        lastServerError = `Setup konnte nicht gesendet werden: ${err?.message || 'Sende-Fehler'}`;
        try {
          ws.close(4001, 'Setup send failed');
        } catch {
          // ignore
        }
      }
    };

    ws.onmessage = async (ev) => {
      if (ws !== liveWs || liveUserStopped) return;
      try {
        let raw = '';
        if (typeof ev.data === 'string') {
          raw = ev.data;
        } else if (ev.data instanceof ArrayBuffer) {
          raw = new TextDecoder().decode(ev.data);
        } else if (ev.data && typeof ev.data.text === 'function') {
          raw = await ev.data.text();
        }
        if (!raw) return;
        const msg = JSON.parse(raw);

        if (msg?.error?.message) {
          lastServerError = `${msg.error.code || ''} ${msg.error.message}`.trim();
        }

        if (msg?.setupComplete !== undefined) {
          liveSetupComplete = true;
          clearLiveSetupTimer();
          liveStatus = 'listening';
          liveStatusNote = buildListeningNote();
          renderChatDrawer();
          if (liveMicStream && liveAudioCtx) {
            attachMicPipelineToAudioContext();
          }
          return;
        }

        const sc = msg?.serverContent;
        if (!sc) return;

        if (sc.interrupted) {
          flushLiveAudioPlayback();
          liveTurnHadInterrupted = true;
          liveModelTranscript = '';
          liveReplyTextFallback = '';
          liveStatus = 'listening';
          liveStatusNote = buildListeningNote();
          updateLiveStatusBarDom();
        }

        if (sc.inputTranscription?.text) {
          liveUserTranscript += sc.inputTranscription.text;
        }
        if (sc.outputTranscription?.text) {
          liveModelTranscript += sc.outputTranscription.text;
        }

        const parts = sc.modelTurn?.parts || [];
        for (const p of parts) {
          if (p.text && !p.thought) {
            liveReplyTextFallback += p.text;
          }
          if (p.inlineData?.data && String(p.inlineData?.mimeType || '').toLowerCase().includes('audio/pcm')) {
            const rate = parseSampleRateFromMime(p.inlineData.mimeType, 24000);
            playLivePcmChunk(p.inlineData.data, rate);
          }
        }

        if (sc.turnComplete) {
          const userTxt = liveUserTranscript.trim();
          const modelTxt = (liveModelTranscript || liveReplyTextFallback).trim();
          if (userTxt) {
            liveSessionUserTranscript = liveSessionUserTranscript
              ? `${liveSessionUserTranscript} ${userTxt}`
              : userTxt;
          }
          liveUserTranscript = '';
          liveModelTranscript = '';
          liveReplyTextFallback = '';
          liveTurnHadInterrupted = false;
          let added = false;
          if (userTxt) {
            chatHistory.push({ role: 'user', text: userTxt, screenshotUrl: '' });
            added = true;
          }
          if (modelTxt) {
            chatHistory.push({ role: 'assistant', text: modelTxt, screenshotUrl: '' });
            added = true;
          }
          if (liveActiveSources.size === 0 && liveStatus !== 'error') {
            liveStatus = 'listening';
            liveStatusNote = buildListeningNote();
          }
          if (added) renderChatDrawer();
          else updateLiveStatusBarDom();
        }
      } catch {
        // ignore single malformed frame
      }
    };

    ws.onerror = () => {
      if (ws !== liveWs || liveUserStopped) return;
      if (!lastServerError) {
        lastServerError = 'Netzwerk- oder Handshake-Fehler';
      }
    };

    ws.onclose = (ev) => {
      if (ws !== liveWs) return;
      clearLiveSetupTimer();
      liveWs = null;
      if (liveUserStopped) return;

      const code = typeof ev?.code === 'number' ? ev.code : 1006;
      const reason = String(ev?.reason || lastServerError || '').trim();
      const isAuthError = /api key|invalid.*key|permission|unauthorized|unauthenticated|forbidden/i.test(reason) || code === 1008 && /api key/i.test(reason);

      if (!liveSetupComplete && !isAuthError) {
        if ((code === 1007 || /transcription|unknown field/i.test(reason)) && !liveRetryNoTranscript) {
          liveRetryNoTranscript = true;
          openGeminiLiveWebSocketAttempt(apiKey);
          return;
        }
        if (liveModelIndex + 1 < GEMINI_LIVE_MODELS.length) {
          liveModelIndex += 1;
          liveRetryNoTranscript = false;
          openGeminiLiveWebSocketAttempt(apiKey);
          return;
        }
      }

      const aqHint = isAqAuthKey(apiKey)
        ? ' · Hinweis: Live-WebSocket erfordert i. d. R. einen AI-Studio-Key (AIza…)'
        : '';
      const detail = `WebSocket Code ${code}${reason ? ` · ${reason}` : ''}${aqHint}`;
      liveMicError = '';
      liveMuted = false;
      cleanupLiveMediaAndWs();
      liveStatus = 'error';
      liveStatusNote = `Verbindung getrennt (${detail})`;
      showToast?.(liveStatusNote);
      renderChatDrawer();
    };
  }

  async function startGeminiLiveSession(options = {}) {
    if (liveStatus === 'connecting' || liveStatus === 'listening' || liveStatus === 'speaking') {
      stopGeminiLiveSession();
      return;
    }

    const focused = options && (options.systemText || options.onEnd);
    if (focused) {
      liveSystemTextOverride =
        typeof options.systemText === 'string' && options.systemText.trim()
          ? options.systemText.trim()
          : null;
      liveOnEndCallback = typeof options.onEnd === 'function' ? options.onEnd : null;
    } else {
      liveSystemTextOverride = null;
      liveOnEndCallback = null;
    }
    liveSessionUserTranscript = '';
    liveSessionStartedAt = Date.now();

    const settings = getSettings?.() || {};
    const apiKey = normalizeApiKey(settings.geminiApiKey);
    if (!apiKey) {
      liveSystemTextOverride = null;
      liveOnEndCallback = null;
      liveSessionStartedAt = 0;
      liveStatus = 'error';
      liveStatusNote = 'Fehlender Gemini API-Key — bitte in Einstellungen → KI & Stimme hinterlegen.';
      showToast?.(liveStatusNote);
      renderChatDrawer();
      return false;
    }

    liveUserStopped = false;
    liveSetupComplete = false;
    liveMuted = false;
    liveMicError = '';
    liveModelIndex = 0;
    liveRetryNoTranscript = false;
    liveStatus = 'connecting';
    liveStatusNote = 'Verbinde…';

    // User-Gesture-Pflicht in Android WebView: AudioContexts synchron IM Klick-Handler öffnen & resumen!
    const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (AudioCtx) {
      try {
        if (!liveAudioCtx || liveAudioCtx.state === 'closed') {
          try {
            liveAudioCtx = new AudioCtx({ sampleRate: 16000 });
          } catch {
            liveAudioCtx = new AudioCtx();
          }
        }
        if (liveAudioCtx.state === 'suspended') {
          liveAudioCtx.resume().catch(() => {});
        }
      } catch (err) {
        liveMicError = `AudioContext: ${err?.message || 'nicht verfügbar'}`;
      }
      try {
        if (!livePlayCtx || livePlayCtx.state === 'closed') {
          try {
            livePlayCtx = new AudioCtx({ sampleRate: 24000 });
          } catch {
            livePlayCtx = new AudioCtx();
          }
        }
        if (livePlayCtx.state === 'suspended') {
          livePlayCtx.resume().catch(() => {});
        }
      } catch {
        // ignore playback init fallback
      }
    }

    renderChatDrawer();

    // Mikrofon noch vor setupComplete anfordern, während User-Gesture frisch ist
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        liveMicStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        const errName = err?.name || 'Mikrofonfehler';
        const errMsg = err?.message || 'Zugriff verweigert';
        liveMicError = `${errName}: ${errMsg}`;
        liveMicStream = null;
      }
    } else {
      liveMicError = 'Kein getUserMedia im Browser/WebView verfügbar';
      liveMicStream = null;
    }

    if (liveUserStopped) {
      cleanupLiveMediaAndWs();
      return;
    }

    // Falls WebSocket bereits vor Abschluss von getUserMedia eröffnet wurde, würde openGeminiLiveWebSocketAttempt unten starten
    openGeminiLiveWebSocketAttempt(apiKey);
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

    const customCtx = loadCustomContext();
    const vocabLines = getActiveVocabLines();
    const isLiveActive = liveStatus === 'connecting' || liveStatus === 'listening' || liveStatus === 'speaking';

    drawer.innerHTML = `
      <div class="ux-chat-head">
        <div>
          <strong>KI-Lernassistent</strong>
          <div class="clean-word-meta" id="ux-chat-context-badge">Kontext: ${escapeHtml(activeContext.title)} · ${vocabLines.length} Vokabeln</div>
        </div>
        <div style="display:flex;gap:0.35rem;align-items:center;">
          <button type="button" class="glass-icon-btn ${contextPanelOpen || customCtx ? 'is-active' : ''}" id="ux-chat-ctx-btn" title="Eigenes Kontextfenster &amp; Lernvokabeln">Kontext</button>
          <button type="button" class="glass-icon-btn ${isLiveActive ? 'is-active' : ''}" id="ux-chat-live-btn" title="Gemini Live API (Echtzeit-Sprache &amp; Text)">${isLiveActive ? 'Live ●' : 'Live'}</button>
          <button type="button" class="glass-icon-btn" id="ux-chat-shot-btn" title="Screenshot optional anhängen" aria-label="Screenshot aufnehmen"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></button>
          <button type="button" class="glass-icon-btn" id="ux-chat-close-btn">✕</button>
        </div>
      </div>
      ${
        liveStatus !== 'idle' && liveStatusNote
          ? `<div class="ux-live-status-bar ${liveStatus}" id="ux-live-status-bar">
               <span class="ux-live-status-text"><span class="ux-live-dot" aria-hidden="true"></span><span id="ux-live-status-label">${escapeHtml(liveStatusNote)}</span></span>
               ${
                 isLiveActive
                   ? `<div class="ux-live-actions">
                        <button type="button" class="btn btn-secondary btn-xs ${liveMuted ? 'is-active' : ''}" id="ux-chat-live-mute-btn">${liveMuted ? 'Mikro an' : 'Stumm'}</button>
                        <button type="button" class="btn btn-danger-soft btn-xs" id="ux-chat-live-stop-btn">Stopp</button>
                      </div>`
                   : ''
               }
             </div>`
          : ''
      }
      ${
        contextPanelOpen
          ? `
        <div class="ux-chat-ctx-panel" id="ux-chat-ctx-panel">
          <div class="ux-chat-ctx-meta">
            <span>Eigenes Kontextfenster (für Chat &amp; Gemini Live)</span>
            <span class="mono-metric">${vocabLines.length} Lern-Vokabeln aktiv</span>
          </div>
          <textarea id="ux-chat-custom-ctx-input" rows="2" placeholder="z.B. Fokus auf Subjonctif, B2-Konnektoren oder aktuelle Klausur-Themen…">${escapeHtml(customCtx)}</textarea>
          <div class="btn-row" style="justify-content:flex-end;gap:6px;margin-top:6px;">
            <button type="button" class="btn btn-secondary btn-sm" id="ux-chat-custom-ctx-clear">Leeren</button>
            <button type="button" class="btn btn-primary btn-sm" id="ux-chat-custom-ctx-save">Kontext speichern</button>
          </div>
        </div>
      `
          : ''
      }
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
            ? `<div class="ux-chat-msg assistant">Ich kenne deine <strong>${vocabLines.length} aktuellen Lern-Vokabeln</strong> und deinen Bereich (<strong>${escapeHtml(
                activeContext.title
              )}</strong>).<br/><small>Über <strong>Kontext</strong> kannst du eigene Notizen ablegen; über <strong>Live</strong> startest du die Gemini Live API.</small></div>`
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
        <button type="button" class="ux-quick-chip" data-q="Frage mich 3 meiner aktuellen Lern-Vokabeln ab.">Abfragen</button>
        <button type="button" class="ux-quick-chip" data-q="Erkläre mir diese Stelle einfach.">Erklären</button>
        <button type="button" class="ux-quick-chip" data-q="Übersetze den sichtbaren Inhalt kurz ins Deutsche.">Übersetzen</button>
      </div>
      <form class="ux-chat-form" id="ux-chat-form">
        <button type="button" class="glass-icon-btn ${isLiveActive && !liveMuted ? 'is-active' : ''}" id="ux-chat-mic-btn" title="${isLiveActive ? (liveMuted ? 'Live-Mikrofon einschalten' : 'Live-Mikrofon stummschalten') : 'Frage einsprechen / Live-Sprache'}" aria-label="Frage einsprechen"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/></svg></button>
        <input type="text" id="ux-chat-input" placeholder="${isLiveActive ? 'Nachricht an Gemini Live…' : 'Frage zu Vokabeln oder Lernstelle…'}" autocomplete="off" />
        <button type="submit" class="btn btn-primary btn-sm" ${isSending ? 'disabled' : ''}>Senden</button>
      </form>
    `;

    drawer.querySelector('#ux-chat-close-btn')?.addEventListener('click', () => {
      stopGeminiLiveSession({ silent: true });
      chatOpen = false;
      renderChatDrawer();
    });
    drawer.querySelector('#ux-chat-ctx-btn')?.addEventListener('click', () => {
      contextPanelOpen = !contextPanelOpen;
      renderChatDrawer();
    });
    drawer.querySelector('#ux-chat-live-btn')?.addEventListener('click', () => {
      startGeminiLiveSession();
    });
    drawer.querySelector('#ux-chat-live-stop-btn')?.addEventListener('click', () => {
      stopGeminiLiveSession();
    });
    drawer.querySelector('#ux-chat-live-mute-btn')?.addEventListener('click', () => {
      toggleLiveMute();
    });
    drawer.querySelector('#ux-chat-custom-ctx-save')?.addEventListener('click', () => {
      const val = drawer.querySelector('#ux-chat-custom-ctx-input')?.value || '';
      saveCustomContext(val);
      contextPanelOpen = false;
      showToast?.('Eigenes Kontextfenster gespeichert');
      renderChatDrawer();
    });
    drawer.querySelector('#ux-chat-custom-ctx-clear')?.addEventListener('click', () => {
      saveCustomContext('');
      const inp = drawer.querySelector('#ux-chat-custom-ctx-input');
      if (inp) inp.value = '';
      showToast?.('Eigenes Kontextfenster geleert');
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
      if (liveStatus === 'listening' || liveStatus === 'speaking') {
        toggleLiveMute();
        return;
      }
      const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
      if (!SpeechRec) {
        startGeminiLiveSession();
        return;
      }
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
    startFocusedLiveDrill,
    stopGeminiLiveSession,
    toggleLiveDictation,
    toggleChatDrawer,
    openChatWithAutoScreenshot,
    performSafeUpdateAndMigrate,
    completePendingMigrationAfterReload,
  };
}
