import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGeminiCandidateRoutes, GEMINI_FAST_TEXT_MODELS } from '../gemini-client.js';

test('AI Studio Keys (AIza...) routen standardmäßig strikt auf Google AI Studio', () => {
  const routes = buildGeminiCandidateRoutes(
    'AIzaTestKeyOnlyForUnitTests',
    GEMINI_FAST_TEXT_MODELS[0],
    GEMINI_FAST_TEXT_MODELS.slice(1)
  );
  assert.ok(routes.length >= 1);
  assert.ok(routes.every((r) => r.surface === 'studio'));
  assert.ok(routes.every((r) => r.url.startsWith('https://generativelanguage.googleapis.com/')));
  assert.equal(
    routes.some((r) => r.surface === 'vertex' || r.url.includes('aiplatform.googleapis.com')),
    false
  );
});

test('AQ.-Keys routen standardmäßig ZUERST auf Google AI Studio und nutzen aiplatform nur als Fallback', () => {
  const routes = buildGeminiCandidateRoutes(
    'AQ.Ab8RN6TestStudioOrExpressKey',
    GEMINI_FAST_TEXT_MODELS[0],
    GEMINI_FAST_TEXT_MODELS.slice(1)
  );
  assert.ok(routes.length >= 2);
  assert.equal(routes[0].surface, 'studio');
  assert.ok(routes[0].url.startsWith('https://generativelanguage.googleapis.com/'));
  const firstVertexIdx = routes.findIndex((r) => r.surface === 'vertex');
  assert.ok(firstVertexIdx > 0);
  assert.ok(routes[firstVertexIdx].url.startsWith('https://aiplatform.googleapis.com/'));
});

test('Explizite Vertex-Konfiguration bevorzugt aiplatform.googleapis.com', () => {
  const routes = buildGeminiCandidateRoutes(
    'AQ.Ab8RN6TestExplicitVertex',
    GEMINI_FAST_TEXT_MODELS[0],
    GEMINI_FAST_TEXT_MODELS.slice(1),
    { preferVertex: true }
  );
  assert.equal(routes[0].surface, 'vertex');
  assert.ok(routes[0].url.startsWith('https://aiplatform.googleapis.com/'));
});

