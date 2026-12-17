'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

function loadEnvFile() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

const { runResearchAgent } = require('./briefAgent');
const { createStorage } = require('./storage');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3050);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, reqPath) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(resolved);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': content.length
  });
  res.end(content);
}

function createAppServer({ storage = createStorage(), researchFn = runResearchAgent } = {}) {
  return http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        const geminiConfigured = Boolean(
          process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here'
        );
        return sendJson(res, 200, {
          ok: true,
          service: 'business-research-agent',
          geminiConfigured,
          sources: ['Official Website', 'Wikipedia', 'Wikidata', 'DuckDuckGo', 'Clearbit', 'Google News RSS', 'Hacker News', 'GitHub']
        });
      }

      if (req.method === 'GET' && pathname === '/api/briefs') {
        return sendJson(res, 200, { briefs: storage.listBriefs() });
      }

      if (req.method === 'POST' && pathname === '/api/research') {
        const body = await readJsonBody(req);
        const companyName = String(body.companyName || '').trim();
        const websiteHint = String(body.websiteHint || '').trim();

        if (!companyName || companyName.length < 2) {
          return sendJson(res, 400, { error: 'Please enter a valid business or company name (at least 2 characters).' });
        }
        if (companyName.length > 100) {
          return sendJson(res, 400, { error: 'Company name must be 100 characters or fewer.' });
        }

        const brief = await researchFn({ companyName, websiteHint });
        storage.saveBrief(brief);
        return sendJson(res, 200, { brief });
      }

      const mdMatch = pathname.match(/^\/api\/briefs\/([^/]+)\/markdown$/);
      if (req.method === 'GET' && mdMatch) {
        const brief = storage.getBrief(decodeURIComponent(mdMatch[1]));
        if (!brief) return sendJson(res, 404, { error: 'Brief not found' });
        const slug = brief.companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company';
        const md = brief.markdown || '';
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${slug}-brief.md"`,
          'Content-Length': Buffer.byteLength(md)
        });
        return res.end(md);
      }

      const deleteMatch = pathname.match(/^\/api\/briefs\/([^/]+)$/);
      if (req.method === 'DELETE' && deleteMatch) {
        const removed = storage.deleteBrief(decodeURIComponent(deleteMatch[1]));
        if (!removed) return sendJson(res, 404, { error: 'Brief not found' });
        return sendJson(res, 200, { deleted: true });
      }

      if (req.method === 'GET') {
        return serveStaticFile(res, pathname);
      }

      return sendJson(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      const status = /invalid json|too large/i.test(err.message) ? 400 : 500;
      return sendJson(res, status, { error: err.message || 'Internal server error' });
    }
  });
}

if (require.main === module) {
  const server = createAppServer();
  server.listen(PORT, () => {
    console.log(`Business Research Agent running at http://localhost:${PORT}`);
  });
}

module.exports = { createAppServer };
