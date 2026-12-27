import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V21_DIR = path.resolve(__dirname, '..');
const V2_DIR = path.resolve(V21_DIR, '..');
const ROOT_DIR = path.resolve(V2_DIR, '..');

const STARTUP_FILES = [
  'index.html',
  'style.css',
  'app.js',
  'vendor/ts-fsrs.js',
  'fsrs-scheduler.js',
  'folder-tree.js',
  'ai-router.js',
  'anti-shelf-help.js',
  'french-abitur-data.js',
  'french-grammar.js',
  'feed-schema-data.js',
  'feed-recommender.js',
  'dopamine-feed.js',
  'daily-loop.js',
  'vocab-podcast.js',
  'backup-sync.js',
  'firebase-config.js',
  'abitur.js',
  'data/folders.json',
  'data/vocab.json',
  'data/settings.json',
];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(V21_DIR, 'server.mjs')], {
      cwd: V21_DIR,
      env: { ...process.env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Server failed to start within 5s. stderr: ${stderr}`));
    }, 5000);

    child.stdout.on('data', (chunk) => {
      if (chunk.toString('utf8').includes(`127.0.0.1:${port}`)) {
        clearTimeout(timer);
        resolve(child);
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early with code ${code}. stderr: ${stderr}`));
    });
  });
}

function httpRequest(port, reqPath, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('V2/V2.1 static server: compression, ETag 304 revalidation, cache headers, and security', async (t) => {
  const port = await getFreePort();
  const serverProc = await startServer(port);
  t.after(() => {
    serverProc.kill('SIGTERM');
  });

  await t.test('Cold-load across 21 startup files compresses with brotli <= 792,911 bytes and decodes byte-identically', async () => {
    let totalWireBytes = 0;
    for (const rel of STARTUP_FILES) {
      const diskBuf = fs.readFileSync(path.join(V21_DIR, rel));
      const res = await httpRequest(port, `/${rel}`, {
        headers: { 'Accept-Encoding': 'gzip, br' },
      });

      assert.equal(res.status, 200, `${rel} should return 200`);
      assert.ok(res.headers.etag, `${rel} must include ETag`);
      assert.equal(res.headers.vary, 'Accept-Encoding', `${rel} must include Vary: Accept-Encoding`);
      assert.ok(res.headers['cache-control'], `${rel} must include Cache-Control`);
      assert.ok(!res.headers['cache-control'].includes('no-store'), `${rel} must not send no-store`);

      totalWireBytes += res.body.length;

      if (diskBuf.length > 256) {
        assert.equal(res.headers['content-encoding'], 'br', `${rel} should negotiate br`);
        const decoded = zlib.brotliDecompressSync(res.body);
        assert.equal(Buffer.compare(decoded, diskBuf), 0, `${rel} decoded brotli body must match disk`);
      } else {
        assert.equal(res.headers['content-encoding'], undefined, `${rel} <= 256 bytes should not be compressed`);
        assert.equal(Buffer.compare(res.body, diskBuf), 0, `${rel} raw body must match disk`);
      }
    }

    assert.ok(
      totalWireBytes <= 792911,
      `Brotli cold-load transfer (${totalWireBytes} bytes) must be <= 792,911 bytes`
    );
  });

  await t.test('Cold-load across 21 startup files compresses with gzip <= 1,046,676 bytes and decodes byte-identically', async () => {
    let totalWireBytes = 0;
    for (const rel of STARTUP_FILES) {
      const diskBuf = fs.readFileSync(path.join(V21_DIR, rel));
      const res = await httpRequest(port, `/${rel}`, {
        headers: { 'Accept-Encoding': 'gzip' },
      });

      assert.equal(res.status, 200);
      totalWireBytes += res.body.length;

      if (diskBuf.length > 256) {
        assert.equal(res.headers['content-encoding'], 'gzip', `${rel} should negotiate gzip`);
        const decoded = zlib.gunzipSync(res.body);
        assert.equal(Buffer.compare(decoded, diskBuf), 0, `${rel} decoded gzip body must match disk`);
      }
    }

    assert.ok(
      totalWireBytes <= 1046676,
      `Gzip cold-load transfer (${totalWireBytes} bytes) must be <= 1,046,676 bytes`
    );
  });

  await t.test('Tiered Cache-Control headers, HEAD, and ETag 304 Not Modified on data/vocab.json', async () => {
    const swRes = await httpRequest(port, '/sw.js');
    assert.equal(swRes.status, 200);
    assert.equal(swRes.headers['cache-control'], 'no-cache');

    const indexRes = await httpRequest(port, '/index.html');
    assert.equal(indexRes.status, 200);
    assert.equal(indexRes.headers['cache-control'], 'no-cache');

    const firstVocab = await httpRequest(port, '/data/vocab.json', {
      headers: { 'Accept-Encoding': 'gzip, br' },
    });
    assert.equal(firstVocab.status, 200);
    assert.equal(firstVocab.headers['cache-control'], 'public, max-age=300, stale-while-revalidate=86400');
    assert.ok(firstVocab.headers.etag);

    const conditionalVocab = await httpRequest(port, '/data/vocab.json', {
      headers: {
        'Accept-Encoding': 'gzip, br',
        'If-None-Match': firstVocab.headers.etag,
      },
    });
    assert.equal(conditionalVocab.status, 304);
    assert.equal(conditionalVocab.body.length, 0);
    assert.equal(conditionalVocab.headers.etag, firstVocab.headers.etag);
    assert.equal(conditionalVocab.headers.vary, 'Accept-Encoding');

    const headVocab = await httpRequest(port, '/data/vocab.json', {
      method: 'HEAD',
      headers: { 'Accept-Encoding': 'gzip, br' },
    });
    assert.equal(headVocab.status, 200);
    assert.equal(headVocab.body.length, 0);
    assert.equal(Number(headVocab.headers['content-length']), firstVocab.body.length);
  });

  await t.test('Preserves 404, 403 path traversal, and /api/* no-store semantics', async () => {
    const missing = await httpRequest(port, '/does-not-exist.json');
    assert.equal(missing.status, 404);

    const traversal = await httpRequest(port, '/%2e%2e/package.json');
    assert.equal(traversal.status, 403);

    const apiRes = await httpRequest(port, '/api/feed/telemetry');
    assert.equal(apiRes.status, 200);
    assert.equal(apiRes.headers['cache-control'], 'no-store');
  });
});

test('Client bootstrap, service workers, and Android LocalAssetServer avoid cache-busting regressions', () => {
  const clientFiles = [
    path.join(V21_DIR, 'app.js'),
    path.join(V21_DIR, 'abitur.js'),
    path.join(V2_DIR, 'app.js'),
    path.join(ROOT_DIR, 'app.js'),
  ];
  for (const file of clientFiles) {
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(!src.includes('?v=${Date.now()}'), `${file} must not append ?v=\${Date.now()}`);
    assert.ok(!src.includes('?v=${bust}'), `${file} must not append ?v=\${bust}`);
  }

  const swFiles = [
    path.join(V21_DIR, 'sw.js'),
    path.join(V2_DIR, 'sw.js'),
    path.join(ROOT_DIR, 'sw.js'),
  ];
  for (const file of swFiles) {
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(!src.includes("cache: 'reload'"), `${file} must not force cache: 'reload'`);
    assert.ok(!src.includes("cache: 'no-store'"), `${file} must not force cache: 'no-store'`);
  }

  const mainActivitySrc = fs.readFileSync(
    path.join(V21_DIR, 'android/src/com/vocabeln/app/MainActivity.java'),
    'utf8'
  );
  const localServerSection = mainActivitySrc.slice(mainActivitySrc.indexOf('class LocalAssetServer'));
  assert.ok(localServerSection.includes('keep-alive'), 'LocalAssetServer must support keep-alive');
  assert.ok(localServerSection.includes('if-none-match'), 'LocalAssetServer must handle If-None-Match');
  assert.ok(localServerSection.includes('304 Not Modified'), 'LocalAssetServer must return 304 Not Modified');
  assert.ok(
    localServerSection.includes('public, max-age=3600'),
    'LocalAssetServer must return Cache-Control: public, max-age=3600'
  );
  assert.ok(
    !localServerSection.includes('ByteArrayOutputStream'),
    'LocalAssetServer must not buffer assets into ByteArrayOutputStream'
  );
});
