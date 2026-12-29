// Local HTTP + SSE server for the live Birch review dashboard.
// Always binds to 127.0.0.1 so repo metadata is never exposed to the LAN.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeRepo, repoInfo, birchPaths, saveGoal, loadInsights, saveInsights } from './index.mjs';
import { fingerprint, git } from './git.mjs';

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

export function startServer({ repo, port = 0, limit = 400, range = null, pollMs = 2000 } = {}) {
  const info = repoInfo(repo);
  const paths = birchPaths(info);
  const watchedFiles = [paths.config, paths.sharedGoal, paths.privateGoal, paths.insights];

  let cachedModel = analyzeRepo(info.root, { limit, range });
  let lastFp = fingerprint(info.root, watchedFiles);
  const clients = new Set();

  function refresh(force = false) {
    const fp = fingerprint(info.root, watchedFiles);
    if (!force && fp === lastFp) return false;
    lastFp = fp;
    try {
      cachedModel = analyzeRepo(info.root, { limit, range });
      broadcast('update', { head: cachedModel.meta.head, generatedAt: cachedModel.meta.generatedAt });
      return true;
    } catch {
      return false;
    }
  }

  function broadcast(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
      try { res.write(msg); } catch { clients.delete(res); }
    }
  }

  const timer = setInterval(() => refresh(false), pollMs);
  timer.unref?.();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/api/model') {
      refresh(false);
      return sendJson(res, 200, cachedModel);
    }

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      res.write(`event: hello\ndata: ${JSON.stringify({ repo: info.name, head: cachedModel.meta.head })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/goal') {
      try {
        const body = await readBody(req);
        const { text, shared } = JSON.parse(body || '{}');
        if (typeof text !== 'string' || !text.trim()) return sendJson(res, 400, { error: 'Goal text required' });
        const file = saveGoal(info, text, { shared: Boolean(shared) });
        refresh(true);
        return sendJson(res, 200, { ok: true, path: file });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/branch') {
      try {
        const body = await readBody(req);
        const { name, from, description, checkout = true } = JSON.parse(body || '{}');
        const branchName = String(name || '').trim();
        if (!branchName) return sendJson(res, 400, { error: 'Branch name is required' });
        if (branchName.startsWith('-')) return sendJson(res, 400, { error: 'Invalid branch name' });
        const check = git(info.root, ['check-ref-format', '--branch', branchName], { allowFail: true });
        if (check == null) return sendJson(res, 400, { error: `Invalid branch name: ${branchName}` });
        const exists = git(info.root, ['rev-parse', '--verify', '-q', `refs/heads/${branchName}`], { allowFail: true });
        if (exists) return sendJson(res, 409, { error: `Branch "${branchName}" already exists` });

        const base = String(from || '').trim() || cachedModel.meta.defaultBranch || 'HEAD';
        const baseCheck = git(info.root, ['rev-parse', '--verify', '-q', base], { allowFail: true });
        if (!baseCheck) return sendJson(res, 400, { error: `Base ref "${base}" not found` });

        if (checkout) {
          git(info.root, ['checkout', '-b', branchName, base]);
        } else {
          git(info.root, ['branch', branchName, base]);
        }

        const desc = String(description || '').trim();
        if (desc) {
          const existing = loadInsights(info) || { verdict: '', summary: '', risks: [], suggestions: [] };
          const branchSummaries = { ...(existing.branchSummaries || {}) };
          branchSummaries[branchName] = desc.endsWith('.') ? `${desc} Branch created from ${base} with no commits yet.` : `${desc}. Branch created from ${base} with no commits yet.`;
          saveInsights(repoInfo(info.root), { ...existing, branchSummaries });
        }

        refresh(true);
        return sendJson(res, 201, { ok: true, name: branchName, base, checkedOut: Boolean(checkout) });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/refresh') {
      refresh(true);
      return sendJson(res, 200, { ok: true, head: cachedModel.meta.head });
    }

    if (req.method === 'GET') {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const file = path.resolve(UI_DIR, rel);
      if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(file);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
      return;
    }

    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        url: `http://127.0.0.1:${actualPort}`,
        localhostUrl: `http://localhost:${actualPort}`,
        port: actualPort,
        repo: info.root,
        refresh: () => refresh(true),
        close: () => new Promise((done) => {
          clearInterval(timer);
          for (const res of clients) { try { res.end(); } catch { /* ignore */ } }
          clients.clear();
          server.close(() => done());
        }),
      });
    });
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1024 * 1024) { req.destroy(); reject(new Error('Body too large')); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}
