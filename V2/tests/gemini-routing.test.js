import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGeminiCandidateRoutes, GEMINI_FAST_TEXT_MODELS } from '../gemini-client.js';

test('AI Studio Keys (AIza...) routen strikt auf Google AI Studio und niemals auf aiplatform.googleapis.com', () => {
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

test('AQ.-Keys behalten Studio- und Vertex-Failover-Routen bei', () => {
  const routes = buildGeminiCandidateRoutes(
    'AQ.TestVertexExpressKeyOnly',
    GEMINI_FAST_TEXT_MODELS[0],
    GEMINI_FAST_TEXT_MODELS.slice(1)
  );
  const surfaces = new Set(routes.map((r) => r.surface));
  assert.equal(surfaces.has('studio'), true);
  assert.equal(surfaces.has('vertex'), true);
});
