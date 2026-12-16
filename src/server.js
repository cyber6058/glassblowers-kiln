/**
 * Localhost HTTP + SSE server bridging @smartspectra/node-sdk to the 60fps browser studio.
 * Never persists biometric signals, video frames, or API keys to disk.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SmartSpectraBridge } from './sdk-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const SRC_DIR = path.resolve(__dirname);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function readJsonBody(req, limitBytes = 32768) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const raw = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(raw);
}

export function createAppServer({ bridge = new SmartSpectraBridge(), envApiKey = process.env.SMARTSPECTRA_API_KEY || '' } = {}) {
  const sseClients = new Set();

  function broadcast(event, data) {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(line);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  bridge.on('metrics', (m) => broadcast('metrics', m));
  bridge.on('validation', (v) => broadcast('validation', v));
  bridge.on('status', (s) => broadcast('status', s));
  bridge.on('sdkError', (e) => broadcast('sdkError', e));
  bridge.on('wiped', (w) => broadcast('wiped', w));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/status') {
        return sendJson(res, 200, {
          ...bridge.getState(),
          hasEnvApiKey: Boolean(envApiKey && envApiKey.trim()),
          cameras: SmartSpectraBridge.listCameras(),
        });
      }

      if (req.method === 'GET' && pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Content-Type-Options': 'nosniff',
        });
        res.write(`event: status\ndata: ${JSON.stringify(bridge.getState())}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/readiness') {
        const body = await readJsonBody(req);
        if (body.consent !== true) {
          return sendJson(res, 403, { error: 'Explicit camera consent is required before checking device readiness.' });
        }
        const key = (typeof body.apiKey === 'string' && body.apiKey.trim()) || envApiKey;
        const result = await bridge.checkReadiness({
          apiKey: key,
          cameraId: typeof body.cameraId === 'string' ? body.cameraId : '',
          enableTelemetry: Boolean(body.enableTelemetry),
        });
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/session/start') {
        const body = await readJsonBody(req);
        if (body.consent !== true) {
          return sendJson(res, 403, { error: 'Explicit consent is required before opening camera or preview.' });
        }
        if (body.mode === 'sandbox') {
          const state = await bridge.startSandbox({ consent: true });
          return sendJson(res, 200, state);
        }
        const key = (typeof body.apiKey === 'string' && body.apiKey.trim()) || envApiKey;
        const state = await bridge.startLive({
          apiKey: key,
          cameraId: typeof body.cameraId === 'string' ? body.cameraId : '',
          videoFile: typeof body.videoFile === 'string' ? body.videoFile.trim() : '',
          enableTelemetry: Boolean(body.enableTelemetry),
          consent: true,
        });
        return sendJson(res, 200, state);
      }

      if (req.method === 'POST' && pathname === '/api/session/stop') {
        await bridge.stop();
        return sendJson(res, 200, bridge.getState());
      }

      if (req.method === 'POST' && pathname === '/api/session/wipe') {
        const state = await bridge.wipe();
        return sendJson(res, 200, state);
      }

      if (req.method === 'POST' && pathname === '/api/sandbox/controls') {
        const body = await readJsonBody(req);
        bridge.updateSandboxControls(body);
        return sendJson(res, 200, { ok: true });
      }

      // Serve shared kiln.js module for browser ES import.
      if (req.method === 'GET' && pathname === '/shared/kiln.js') {
        const file = path.join(SRC_DIR, 'kiln.js');
        res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-cache' });
        return fs.createReadStream(file).pipe(res);
      }

      // Serve static files from public/.
      if (req.method === 'GET') {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(PUBLIC_DIR, rel);
        const insidePublic = resolved.startsWith(PUBLIC_DIR + path.sep);
        if (!insidePublic || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
          return sendJson(res, 404, { error: 'Not found' });
        }
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        });
        return fs.createReadStream(resolved).pipe(res);
      }

      return sendJson(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || 'Request failed' });
    }
  });

  server.closeAll = async () => {
    for (const c of sseClients) {
      try { c.end(); } catch {}
    }
    sseClients.clear();
    await bridge.stop();
    await new Promise((resolve) => server.close(resolve));
  };

  return { server, bridge };
}

function loadLocalEnvFile() {
  const envPath = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key] && val) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env file.
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  loadLocalEnvFile();
  const port = Number(process.env.PORT || 3847);
  const { server } = createAppServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Glassblower's Kiln running at http://127.0.0.1:${port}`);
    console.log(
      process.env.SMARTSPECTRA_API_KEY
        ? 'SmartSpectra API key detected in environment (ready for live webcam capture).'
        : 'Tip: set SMARTSPECTRA_API_KEY in your shell or paste it in the consent dialog to run live SmartSpectra sensing.'
    );
  });

  const shutdown = async () => {
    await server.closeAll();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
