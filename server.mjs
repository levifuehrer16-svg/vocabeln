import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 5173;
const gzipAsync = promisify(zlib.gzip);
const brotliCompressAsync = promisify(zlib.brotliCompress);

const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.webmanifest', '.svg']);
const COMPRESSION_MIN_BYTES = 256;
const MAX_COMPRESSED_CACHE_ENTRIES = 128;
const MAX_COMPRESSED_CACHE_BYTES = 32 * 1024 * 1024;
const compressedCache = new Map();
let compressedCacheBytes = 0;

function getCachedCompressed(key) {
  if (!compressedCache.has(key)) return null;
  const buf = compressedCache.get(key);
  compressedCache.delete(key);
  compressedCache.set(key, buf);
  return buf;
}

function setCachedCompressed(key, buf) {
  if (!buf || buf.length > MAX_COMPRESSED_CACHE_BYTES) return;
  if (compressedCache.has(key)) {
    compressedCacheBytes -= compressedCache.get(key).length;
    compressedCache.delete(key);
  }
  while (
    compressedCache.size > 0 &&
    (compressedCache.size >= MAX_COMPRESSED_CACHE_ENTRIES ||
      compressedCacheBytes + buf.length > MAX_COMPRESSED_CACHE_BYTES)
  ) {
    const oldestKey = compressedCache.keys().next().value;
    compressedCacheBytes -= compressedCache.get(oldestKey).length;
    compressedCache.delete(oldestKey);
  }
  compressedCache.set(key, buf);
  compressedCacheBytes += buf.length;
}

function negotiateEncoding(acceptEncodingHeader) {
  if (!acceptEncodingHeader) return null;
  let brQ = 0;
  let gzipQ = 0;
  for (const part of String(acceptEncodingHeader).toLowerCase().split(',')) {
    const segments = part.trim().split(';');
    const enc = segments[0].trim();
    let q = 1;
    for (let i = 1; i < segments.length; i++) {
      const m = segments[i].trim().match(/^q=([0-9.]+)$/);
      if (m) q = Number(m[1]);
    }
    if (Number.isNaN(q) || q <= 0) continue;
    if (enc === 'br' && q > brQ) brQ = q;
    if (enc === 'gzip' && q > gzipQ) gzipQ = q;
  }
  if (brQ > 0 && brQ >= gzipQ) return 'br';
  if (gzipQ > 0) return 'gzip';
  return null;
}

function buildEtag(stat) {
  return `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
}

function etagMatches(ifNoneMatch, etag) {
  if (!ifNoneMatch) return false;
  const target = etag.replace(/^W\//, '');
  for (const raw of String(ifNoneMatch).split(',')) {
    const candidate = raw.trim();
    if (candidate === '*' || candidate.replace(/^W\//, '') === target) {
      return true;
    }
  }
  return false;
}

function getCacheControlForAsset(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  if (normalized === 'sw.js' || normalized === 'index.html' || normalized === 'manifest.webmanifest') {
    return 'no-cache';
  }
  return 'public, max-age=300, stale-while-revalidate=86400';
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// In-Memory Audio-Cache für schnelle, wiederholte englische Aussprache
const ttsCache = new Map();
const MAX_TTS_CACHE = 400;

function splitForTts(text, maxLen = 175) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const parts = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf(' ', maxLen);
    if (cut < 40) cut = maxLen;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

async function fetchEnglishTtsMp3(text, lang) {
  // Strikt auf Englisch (en-GB / en-US) erzwingen — niemals Deutsch!
  const safeLang = lang === 'en-US' ? 'en-US' : 'en-GB';
  const cacheKey = `${safeLang}::${text.toLowerCase()}`;
  if (ttsCache.has(cacheKey)) {
    return ttsCache.get(cacheKey);
  }

  const chunks = splitForTts(text);
  const buffers = [];
  for (const chunk of chunks) {
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${encodeURIComponent(
      safeLang
    )}&q=${encodeURIComponent(chunk)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: 'https://translate.google.com/',
      },
    });
    if (!res.ok) {
      throw new Error(`Upstream TTS HTTP ${res.status}`);
    }
    const ab = await res.arrayBuffer();
    buffers.push(Buffer.from(ab));
  }

  const merged = Buffer.concat(buffers);
  if (merged.length < 128) {
    throw new Error('Leere Audio-Antwort vom TTS-Endpunkt');
  }

  if (ttsCache.size >= MAX_TTS_CACHE) {
    const oldestKey = ttsCache.keys().next().value;
    ttsCache.delete(oldestKey);
  }
  ttsCache.set(cacheKey, merged);
  return merged;
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const cleanUrl = reqUrl.pathname;

  // Kostenloser, klarer Englisch-TTS-Proxy (en-GB / en-US) für Wörter & Beispielsätze
  if (cleanUrl === '/api/tts') {
    const text = (reqUrl.searchParams.get('text') || '').trim().slice(0, 450);
    const lang = reqUrl.searchParams.get('lang') === 'en-US' ? 'en-US' : 'en-GB';
    if (!text) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing text parameter' }));
      return;
    }
    try {
      const mp3 = await fetchEnglishTtsMp3(text, lang);
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': mp3.length,
        'Cache-Control': 'public, max-age=86400',
        'X-TTS-Lang': lang,
      });
      res.end(mp3);
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || 'TTS upstream failed' }));
    }
    return;
  }

  const rawPathname = (req.url || '/').split('?')[0];
  let decodedUrl;
  try {
    decodedUrl = decodeURIComponent(rawPathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const relPath = decodedUrl === '/' ? 'index.html' : decodedUrl.replace(/^\/+/, '');
  const fullPath = path.resolve(__dirname, relPath);
  const rootWithSep = __dirname.endsWith(path.sep) ? __dirname : `${__dirname}${path.sep}`;

  if (fullPath !== __dirname && !fullPath.startsWith(rootWithSep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let stat;
  try {
    stat = await fs.promises.stat(fullPath);
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const etag = buildEtag(stat);
  const cacheControl = getCacheControlForAsset(relPath);

  if (etagMatches(req.headers['if-none-match'], etag)) {
    res.writeHead(304, {
      ETag: etag,
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding',
    });
    res.end();
    return;
  }

  let rawContent;
  try {
    rawContent = await fs.promises.readFile(fullPath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const encoding =
    COMPRESSIBLE_EXTS.has(ext) && rawContent.length > COMPRESSION_MIN_BYTES
      ? negotiateEncoding(req.headers['accept-encoding'])
      : null;

  let payload = rawContent;
  if (encoding) {
    const cacheKey = `${fullPath}::${stat.mtimeMs}::${encoding}`;
    let compressed = getCachedCompressed(cacheKey);
    if (!compressed) {
      compressed = encoding === 'br' ? await brotliCompressAsync(rawContent) : await gzipAsync(rawContent);
      setCachedCompressed(cacheKey, compressed);
    }
    payload = compressed;
  }

  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': payload.length,
    'Cache-Control': cacheControl,
    ETag: etag,
    Vary: 'Accept-Encoding',
  };
  if (encoding) {
    headers['Content-Encoding'] = encoding;
  }

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(payload);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Oxford 5000 App läuft auf http://127.0.0.1:${PORT}/`);
});
