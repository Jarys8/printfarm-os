'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { app, shell } = require('electron');
const { parseGcodeFile } = require('./orca-gcode.cjs');

const DEFAULT_PORT = 7788;
const HEADER = 'x-printfarm-bridge';
const MAX_BODY = 64 * 1024;
const SCRIPT_FILES = ['printfarm-orca.bat'];

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Request body is too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function formatSummary(job) {
  const minutes = Math.round((job.seconds || 0) / 60);
  const time = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  return `${job.partName} · ${job.grams} g · ${time}`;
}

/**
 * Receives one POST per slice/export from the slicer's post-processing hook.
 * Jobs are handed to the renderer, which owns printers, spools and pricing.
 */
function createBridge({ onJob }) {
  const port = Number(process.env.PRINTFARM_BRIDGE_PORT) || DEFAULT_PORT;
  const state = { listening: false, port, error: null, received: 0, scriptDir: null, scriptPath: null };
  let server = null;

  function installScripts() {
    const source = path.join(__dirname, '..', 'integrations', 'orca');
    const target = path.join(app.getPath('userData'), 'orca-bridge');
    fs.mkdirSync(target, { recursive: true });
    for (const file of SCRIPT_FILES) {
      fs.writeFileSync(path.join(target, file), fs.readFileSync(path.join(source, file)));
    }
    state.scriptDir = target;
    state.scriptPath = path.join(target, 'printfarm-orca.bat');
  }

  async function handleJob(req, res) {
    let payload = {};
    try {
      const raw = (await readBody(req)).trim();
      if (!raw) {
        sendJson(res, 400, { ok: false, error: 'A "file" path is required' });
        return;
      }
      // The .bat posts the raw path as text; JSON is accepted for manual/curl use.
      payload = raw.startsWith('{') ? JSON.parse(raw) : { file: raw };
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Invalid request body' });
      return;
    }

    const requested = typeof payload.file === 'string' ? payload.file : payload.filePath;
    if (typeof requested !== 'string' || !requested.trim()) {
      sendJson(res, 400, { ok: false, error: 'A "file" path is required' });
      return;
    }

    const filePath = path.resolve(requested.trim());
    let job;
    try {
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        sendJson(res, 422, { ok: false, error: `File not found: ${filePath}` });
        return;
      }
      job = parseGcodeFile(filePath);
    } catch (err) {
      sendJson(res, 422, { ok: false, error: `Could not read G-code: ${err instanceof Error ? err.message : err}` });
      return;
    }

    // Manual overrides: handy when a slicer writes no usable header, or for curl tests.
    for (const key of ['grams', 'seconds', 'layerHeight', 'nozzle']) {
      const value = Number(payload[key]);
      if (Number.isFinite(value) && value > 0) job[key] = value;
    }
    if (typeof payload.material === 'string' && payload.material.trim()) job.material = payload.material.trim();
    if (typeof payload.printerName === 'string' && payload.printerName.trim()) job.machine = payload.printerName.trim();

    const received = {
      id: `slicer_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      receivedAt: new Date().toISOString(),
      ...job,
    };

    try {
      onJob(received);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Import failed' });
      return;
    }

    state.received += 1;
    sendJson(res, 202, { ok: true, summary: formatSummary(received), job: received });
  }

  function handler(req, res) {
    // A custom header keeps ordinary web pages from posting fake jobs here:
    // it forces a CORS preflight, which this server never grants.
    if (req.headers[HEADER] !== '1') {
      sendJson(res, 403, { ok: false, error: 'Missing X-PrintFarm-Bridge header' });
      return;
    }
    const url = (req.url || '').split('?')[0];
    if (req.method === 'GET' && url === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        app: 'printfarm-os',
        version: app.getVersion(),
        port,
        received: state.received,
      });
      return;
    }
    if (req.method === 'POST' && url === '/api/jobs') {
      void handleJob(req, res);
      return;
    }
    sendJson(res, 404, { ok: false, error: 'Unknown endpoint' });
  }

  function start() {
    try {
      installScripts();
    } catch (err) {
      state.error = `Could not install the slicer scripts: ${err instanceof Error ? err.message : err}`;
    }
    server = http.createServer(handler);
    server.on('error', (err) => {
      state.listening = false;
      state.error =
        err && err.code === 'EADDRINUSE'
          ? `Port ${port} is already in use — close the other PrintFarm OS window.`
          : err instanceof Error
            ? err.message
            : 'Bridge failed to start';
    });
    server.listen(port, '127.0.0.1', () => {
      state.listening = true;
      state.error = null;
    });
  }

  function status() {
    return {
      listening: state.listening,
      port,
      error: state.error,
      received: state.received,
      scriptDir: state.scriptDir,
      scriptPath: state.scriptPath,
      command: state.scriptPath ? `"${state.scriptPath}"` : '',
    };
  }

  function reveal() {
    if (state.scriptPath && fs.existsSync(state.scriptPath)) shell.showItemInFolder(state.scriptPath);
  }

  function stop() {
    if (server) server.close();
    server = null;
    state.listening = false;
  }

  return { start, status, reveal, stop };
}

module.exports = { createBridge };
