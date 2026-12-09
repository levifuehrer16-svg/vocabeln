import test from 'node:test';
import assert from 'node:assert/strict';
import {
  downsampleFloat32ToInt16Pcm,
  encodePcm16Base64,
  decodePcm16Base64ToFloat32,
  parseSampleRateFromMime,
  buildGeminiLiveSetupMessage,
  buildGeminiLiveAudioChunkMessage,
} from '../ux-assistant.js';

test('Gemini Live PCM16 Downsampling: 48 kHz -> 16 kHz reduziert Samples exakt 3:1 und clamp-t korrekt', () => {
  const input = new Float32Array(4800);
  for (let i = 0; i < input.length; i++) {
    input[i] = i % 2 === 0 ? 0.5 : -0.5;
  }
  const pcm16 = downsampleFloat32ToInt16Pcm(input, 48000, 16000);
  assert.equal(pcm16 instanceof Int16Array, true);
  assert.equal(pcm16.length, 1600);

  const clipped = downsampleFloat32ToInt16Pcm(new Float32Array([2.5, -2.5, 0]), 16000, 16000);
  assert.deepEqual(Array.from(clipped), [32767, -32768, 0]);
});

test('Gemini Live PCM16 Base64 Encode/Decode Round-Trip behält Little-Endian-Werte bei', () => {
  const original = new Int16Array([0, 16384, -16384, 32767, -32768]);
  const b64 = encodePcm16Base64(original);
  assert.equal(typeof b64, 'string');
  assert.ok(b64.length > 0);
  const restored = decodePcm16Base64ToFloat32(b64);
  assert.equal(restored.length, original.length);
  assert.ok(Math.abs(restored[1] - 0.5) < 0.001);
  assert.ok(Math.abs(restored[2] + 0.5) < 0.001);
  assert.ok(restored[3] > 0.99);
  assert.equal(restored[4], -1);
});

test('Gemini Live Setup-Handshake erzwingt AUDIO-Modalität, gültige Stimme & Transkription', () => {
  const msg = buildGeminiLiveSetupMessage({
    model: 'gemini-3.8-live',
    systemText: 'Aktuelle Lernvokabeln:\n- [FR] néanmoins = dennoch',
    voiceName: 'Sadaltager', // nicht im Live-Preset -> sicher auf Fenrir zurückfallen
    includeTranscription: true,
  });

  assert.equal(msg.setup.model, 'models/gemini-3.8-live');
  assert.deepEqual(msg.setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(
    msg.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
    'Fenrir'
  );
  assert.ok(msg.setup.systemInstruction.parts[0].text.includes('néanmoins'));
  assert.deepEqual(msg.setup.inputAudioTranscription, {});
  assert.deepEqual(msg.setup.outputAudioTranscription, {});

  const koreMsg = buildGeminiLiveSetupMessage({
    model: 'models/gemini-2.5-flash-native-audio-latest',
    voiceName: 'Kore',
    includeTranscription: false,
  });
  assert.equal(
    koreMsg.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
    'Kore'
  );
  assert.equal('inputAudioTranscription' in koreMsg.setup, false);
});

test('Gemini Live Realtime-Audio-Chunk nutzt aktuelles realtimeInput.audio Format & MIME-Rate-Parser', () => {
  const b64 = encodePcm16Base64(new Int16Array([120, -120]));
  const chunk = buildGeminiLiveAudioChunkMessage(b64, 16000);
  assert.deepEqual(chunk, {
    realtimeInput: {
      audio: {
        mimeType: 'audio/pcm;rate=16000',
        data: b64,
      },
    },
  });
  assert.equal(parseSampleRateFromMime('audio/pcm;rate=24000'), 24000);
  assert.equal(parseSampleRateFromMime('audio/pcm', 24000), 24000);
});
