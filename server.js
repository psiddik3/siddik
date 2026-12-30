import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname);
const PORT = 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const ALLOWED_STATIC_PREFIXES = ['/assets/', '/public/'];
const SPA_CLEAN_ROUTE_PREFIXES = [
  '/community', '/jobs', '/startups', '/alerts',
  '/post/', '/community/', '/jobs/', '/startups/',
  '/startup-community/', '/discover-startup/'
];

const SITE_ORIGIN = 'https://spread-one.in';
const FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects/jobs-1015c/databases/(default)/documents';
let sitemapCache = { xml: '', ts: 0 };

function normalizeUnicodeFontServer(str) {
  return Array.from(String(str || '')).map(ch => {
    const cp = ch.codePointAt(0);
    if (cp >= 0x1D400 && cp <= 0x1D6A3) {
      const idx = (cp - 0x1D400) % 52;
      return String.fromCharCode(idx < 26 ? 65 + idx : 97 + (idx - 26));
    }
    if (cp >= 0x1D7CE && cp <= 0x1D7FF) return String.fromCharCode(48 + ((cp - 0x1D7CE) % 10));
    if (cp >= 0xFF01 && cp <= 0xFF5E) return String.fromCharCode(cp - 0xFEE0);
    return ch;
  }).join('');
}

function buildServerSlug(rawText) {
  const plain = normalizeUnicodeFontServer(String(rawText || ''))
    .replace(/<[^>]*>/g, ' ')
    .replace(/\*\*|__/g, '');
  const firstLine = plain.split(/\r?\n/).map(l => l.trim()).find(Boolean) || '';
  let slug = firstLine.toLowerCase().replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > 68) slug = slug.slice(0, 68).replace(/-[^-]*$/, '').replace(/-+$/, '');
  return slug || 'post';
}

function escapeXml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function readFsStr(fields, key) {
  if (!fields || !fields[key]) return '';
  const f = fields[key];
  return String(f.stringValue ?? f.integerValue ?? f.doubleValue ?? '');
}

async function fetchFsDocs(collectionName) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/${collectionName}?pageSize=150`, { signal: ctrl.signal });
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data.documents) ? data.documents : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function generateDynamicSitemapXml() {
  if (sitemapCache.xml && (Date.now() - sitemapCache.ts < 5 * 60 * 1000)) {
    return sitemapCache.xml;
  }
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    { loc: `${SITE_ORIGIN}/`, lastmod: today, changefreq: 'hourly', priority: '1.0' },
    { loc: `${SITE_ORIGIN}/community`, lastmod: today, changefreq: 'hourly', priority: '0.9' },
    { loc: `${SITE_ORIGIN}/jobs`, lastmod: today, changefreq: 'hourly', priority: '0.9' },
    { loc: `${SITE_ORIGIN}/startups`, lastmod: today, changefreq: 'hourly', priority: '0.9' },
    { loc: `${SITE_ORIGIN}/alerts`, lastmod: today, changefreq: 'hourly', priority: '0.7' }
  ];

  const [homeDocs, commDocs, jobDocs, startupDocs, scDocs, scPostDocs, sjDocs, sjPostDocs] = await Promise.all([
    fetchFsDocs('home_posts'),
    fetchFsDocs('community_posts'),
    fetchFsDocs('founder_job_portal_jobs_v1'),
    fetchFsDocs('startup_posts'),
    fetchFsDocs('startup_communities'),
    fetchFsDocs('startup_community_posts'),
    fetchFsDocs('startup_journeys'),
    fetchFsDocs('startup_journey_posts')
  ]);

  const docId = (d) => String(d.name || '').split('/').pop() || '';
  const docDate = (d) => (d.updateTime || d.createTime || today).slice(0, 10);

  for (const d of homeDocs) {
    const id = docId(d);
    const title = readFsStr(d.fields, 'title') || readFsStr(d.fields, 'content');
    if (id && title) urls.push({ loc: `${SITE_ORIGIN}/post/${buildServerSlug(title)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'weekly', priority: '0.8' });
  }
  for (const d of commDocs) {
    const id = docId(d);
    const q = readFsStr(d.fields, 'question');
    if (id && q) urls.push({ loc: `${SITE_ORIGIN}/community/${buildServerSlug(q)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'weekly', priority: '0.8' });
  }
  for (const d of jobDocs) {
    const id = docId(d);
    const t = readFsStr(d.fields, 'title');
    const c = readFsStr(d.fields, 'company');
    if (id && t) urls.push({ loc: `${SITE_ORIGIN}/jobs/${buildServerSlug(c ? `${t} at ${c}` : t)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'daily', priority: '0.8' });
  }
  for (const d of startupDocs) {
    const id = docId(d);
    const t = readFsStr(d.fields, 'title') || readFsStr(d.fields, 'content');
    if (id && t) urls.push({ loc: `${SITE_ORIGIN}/startups/post/${buildServerSlug(t)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'weekly', priority: '0.7' });
  }
  for (const d of scDocs) {
    const id = docId(d);
    const status = readFsStr(d.fields, 'status');
    const name = readFsStr(d.fields, 'name');
    if (id && name && status !== 'pending' && status !== 'suspended') {
      urls.push({ loc: `${SITE_ORIGIN}/startup-community/${buildServerSlug(name)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'daily', priority: '0.8' });
    }
  }
  for (const d of scPostDocs) {
    const id = docId(d);
    const t = readFsStr(d.fields, 'eventTitle') || readFsStr(d.fields, 'title') || readFsStr(d.fields, 'content');
    if (id && t) urls.push({ loc: `${SITE_ORIGIN}/startup-community/post/${buildServerSlug(t)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'weekly', priority: '0.7' });
  }
  for (const d of sjDocs) {
    const id = docId(d);
    const status = readFsStr(d.fields, 'status');
    const name = readFsStr(d.fields, 'name');
    if (id && name && status === 'approved') {
      urls.push({ loc: `${SITE_ORIGIN}/discover-startup/${buildServerSlug(name)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'daily', priority: '0.8' });
    }
  }
  for (const d of sjPostDocs) {
    const id = docId(d);
    const t = readFsStr(d.fields, 'content');
    if (id && t) urls.push({ loc: `${SITE_ORIGIN}/discover-startup/post/${buildServerSlug(t)}--${encodeURIComponent(id)}`, lastmod: docDate(d), changefreq: 'weekly', priority: '0.7' });
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <lastmod>${escapeXml(u.lastmod)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`).join('\n')}\n</urlset>\n`;
  sitemapCache = { xml, ts: Date.now() };
  return xml;
}

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://www.gstatic.com https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.tailwindcss.com",
  "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:",
  "img-src 'self' https: http: data: blob:",
  "connect-src 'self' https://firestore.googleapis.com https://*.googleapis.com https://*.firebaseio.com https://www.gstatic.com wss://*.firebaseio.com",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

function getSecurityHeaders(contentType, isHtml) {
  const headers = {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'X-XSS-Protection': '1; mode=block',
  };
  if (isHtml) {
    headers['Content-Security-Policy'] = CSP_POLICY;
    headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    headers['Pragma'] = 'no-cache';
    headers['Expires'] = '0';
  }
  if (contentType.startsWith('application/javascript')) {
    headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    headers['Service-Worker-Allowed'] = '/';
  }
  return headers;
}

function sendError(res, statusCode, message) {
  res.writeHead(statusCode, getSecurityHeaders('text/html; charset=utf-8', true));
  res.end(`<h1>${statusCode} ${message}</h1>`);
}

function resolveSafeFile(rawUrlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawUrlPath);
  } catch {
    return { status: 400 };
  }

  // Block null bytes, backslashes, or traversal attempts
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes('..')) {
    return { status: 403 };
  }

  // Normalize exact allowed HTML routes
  if (decoded === '/' || decoded === '' || decoded === '/index.html') {
    return { status: 200, filePath: path.join(ROOT_DIR, 'index.html'), ext: '.html' };
  }
  if (decoded === '/apply' || decoded === '/apply/' || decoded === '/apply/index.html') {
    return { status: 200, filePath: path.join(ROOT_DIR, 'apply', 'index.html'), ext: '.html' };
  }
  if (decoded === '/manifest.json') {
    return { status: 200, filePath: path.join(ROOT_DIR, 'manifest.json'), ext: '.json' };
  }
  if (decoded === '/sw.js') {
    return { status: 200, filePath: path.join(ROOT_DIR, 'sw.js'), ext: '.js' };
  }
  if (decoded === '/robots.txt') {
    return { status: 200, filePath: path.join(ROOT_DIR, 'robots.txt'), ext: '.txt' };
  }
  if (decoded === '/sitemap.xml') {
    return { status: 200, filePath: path.join(ROOT_DIR, 'sitemap.xml'), ext: '.xml' };
  }
  if (decoded === '/favicon.ico') {
    return { status: 200, filePath: path.join(ROOT_DIR, 'assets', 'icons', 'icon-192.png'), ext: '.png' };
  }

  // Block any dotfile or hidden directory (.env, .git, .antigravity, .vscode, etc.)
  const segments = decoded.split('/').filter(Boolean);
  if (segments.some(seg => seg.startsWith('.'))) {
    return { status: 403 };
  }

  // Only allow safe static assets from explicit public directories
  const isAllowedPrefix = ALLOWED_STATIC_PREFIXES.some(prefix => decoded.startsWith(prefix));
  if (!isAllowedPrefix) {
    // Allow SPA fallback for /apply subpaths (e.g. /apply/123)
    if (decoded.startsWith('/apply/')) {
      return { status: 200, filePath: path.join(ROOT_DIR, 'apply', 'index.html'), ext: '.html' };
    }
    // Allow SPA clean SEO routes (/post/..., /community/..., /jobs/..., /startups/..., /startup-community/..., /discover-startup/..., /alerts)
    const isSpaRoute = SPA_CLEAN_ROUTE_PREFIXES.some(prefix => decoded === prefix || decoded.startsWith(prefix));
    if (isSpaRoute) {
      return { status: 200, filePath: path.join(ROOT_DIR, 'index.html'), ext: '.html' };
    }
    return { status: 403 };
  }

  const ext = path.extname(decoded).toLowerCase();
  if (!MIME_TYPES[ext]) {
    return { status: 403 };
  }

  const resolved = path.resolve(ROOT_DIR, '.' + decoded);
  if (!resolved.startsWith(ROOT_DIR + path.sep)) {
    return { status: 403 };
  }

  return { status: 200, filePath: resolved, ext };
}

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendError(res, 405, 'Method Not Allowed');
  }

  const reqPath = (req.url || '/').split('?')[0];

  if (reqPath === '/sitemap.xml') {
    try {
      const xml = await generateDynamicSitemapXml();
      res.writeHead(200, getSecurityHeaders('application/xml; charset=utf-8', false));
      return req.method === 'HEAD' ? res.end() : res.end(xml);
    } catch {
      // Fall through to static sitemap.xml
    }
  }

  const result = resolveSafeFile(reqPath);

  if (result.status !== 200) {
    return sendError(res, result.status, result.status === 403 ? 'Forbidden' : 'Bad Request');
  }

  const { filePath, ext } = result;
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isHtml = ext === '.html';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        return sendError(res, 404, 'Not Found');
      }
      return sendError(res, 500, 'Internal Server Error');
    }
    res.writeHead(200, getSecurityHeaders(contentType, isHtml));
    if (req.method === 'HEAD') {
      return res.end();
    }
    res.end(content);
  });
});

function getNetworkIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

server.listen(PORT, '0.0.0.0', () => {
  const ip = getNetworkIp();
  console.log(`\n🚀 Server is live (Hardened Mode):`);
  console.log(`  📱 Laptop / Local:  http://localhost:${PORT}`);
  console.log(`  📲 Mobile / Wi-Fi:  http://${ip}:${PORT}\n`);
});
