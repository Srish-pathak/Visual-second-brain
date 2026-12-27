import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VaultStore } from './lib/vault.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 2 * 1024 * 1024) {
      throw new Error('Payload too large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export function createRequestHandler({
  vaultDir = process.env.VAULT_DIR || path.join(__dirname, 'vault'),
  publicDir = path.join(__dirname, 'public'),
} = {}) {
  const store = new VaultStore(vaultDir);

  return async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(url.pathname);

      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, service: 'visual-second-brain' });
      }

      if (pathname === '/api/vault' && req.method === 'GET') {
        const [notes, canvas] = await Promise.all([store.listNotes(), store.getCanvas()]);
        return sendJson(res, 200, { notes, canvas });
      }

      if (pathname === '/api/notes' && req.method === 'GET') {
        const notes = await store.listNotes();
        return sendJson(res, 200, { notes });
      }

      if (pathname === '/api/notes' && req.method === 'POST') {
        const payload = await readJsonBody(req);
        const note = await store.saveNote(payload);
        return sendJson(res, 201, { note });
      }

      if (pathname.startsWith('/api/notes/')) {
        const id = pathname.slice('/api/notes/'.length);
        if (!id || id.includes('/')) {
          return sendJson(res, 400, { error: 'Invalid note ID' });
        }

        if (req.method === 'GET') {
          const note = await store.getNote(id);
          return note ? sendJson(res, 200, { note }) : sendJson(res, 404, { error: 'Not found' });
        }

        if (req.method === 'PUT') {
          const payload = await readJsonBody(req);
          const note = await store.saveNote({ ...payload, id });
          return sendJson(res, 200, { note });
        }

        if (req.method === 'DELETE') {
          const deleted = await store.deleteNote(id);
          return deleted ? sendJson(res, 200, { deleted: true }) : sendJson(res, 404, { error: 'Not found' });
        }
      }

      if (pathname === '/api/canvas' && req.method === 'GET') {
        const canvas = await store.getCanvas();
        return sendJson(res, 200, { canvas });
      }

      if (pathname === '/api/canvas' && req.method === 'PUT') {
        const payload = await readJsonBody(req);
        const canvas = await store.saveCanvas(payload);
        return sendJson(res, 200, { canvas });
      }

      if (pathname === '/api/export' && req.method === 'GET') {
        const [notes, canvas] = await Promise.all([store.listNotes(), store.getCanvas()]);
        const bundle = JSON.stringify({ exportedAt: new Date().toISOString(), notes, canvas }, null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="synapse-vault-export.json"',
        });
        return res.end(bundle);
      }

      if (pathname === '/api/import' && req.method === 'POST') {
        const payload = await readJsonBody(req);
        const importedNotes = [];
        for (const item of Array.isArray(payload.notes) ? payload.notes : []) {
          const saved = await store.saveNote(item);
          importedNotes.push(saved);
        }
        if (payload.canvas && typeof payload.canvas === 'object') {
          const current = await store.getCanvas();
          await store.saveCanvas({
            nodes: { ...current.nodes, ...(payload.canvas.nodes || {}) },
            frames: [...current.frames, ...(Array.isArray(payload.canvas.frames) ? payload.canvas.frames : [])],
            manualEdges: [
              ...current.manualEdges,
              ...(Array.isArray(payload.canvas.manualEdges) ? payload.canvas.manualEdges : []),
            ],
          });
        }
        const [notes, canvas] = await Promise.all([store.listNotes(), store.getCanvas()]);
        return sendJson(res, 200, { importedCount: importedNotes.length, notes, canvas });
      }

      // Serve static assets from public/
      const requested = pathname === '/' ? '/index.html' : pathname;
      const resolved = path.resolve(publicDir, '.' + requested);
      if (!resolved.startsWith(path.resolve(publicDir))) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      try {
        const stat = await fs.stat(resolved);
        if (stat.isFile()) {
          const ext = path.extname(resolved);
          const data = await fs.readFile(resolved);
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          return res.end(data);
        }
      } catch {
        // Fall through to 404
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    } catch (err) {
      const status = err instanceof SyntaxError ? 400 : 500;
      sendJson(res, status, { error: err.message || 'Internal server error' });
    }
  };
}

export function createAppServer(options = {}) {
  return http.createServer(createRequestHandler(options));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`Synapse Visual Second Brain running at http://${host}:${port}`);
  });
}
