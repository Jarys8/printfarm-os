'use strict';

/**
 * PrintFarm OS for Linux/Docker: serves the built web app and exposes the same
 * LAN discovery as the desktop app, so cameras and printer discovery work in a
 * browser too.
 *
 * The browser loads camera streams directly from the printers, so only discovery
 * needs this server (and host networking on Docker to see the LAN).
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { scanLan, probePrinter } = require('../electron/lan-scan.cjs');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const DIST = path.resolve(__dirname, '..', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(body);
}

function serveFile(response, filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  });
  response.writeHead(200, {
    'Content-Type': MIME[extension] || 'application/octet-stream',
    'Cache-Control': extension === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  stream.pipe(response);
}

function staticFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const target = path.resolve(DIST, clean || 'index.html');
  if (!target.startsWith(DIST)) return null;
  if (clean && fs.existsSync(target) && fs.statSync(target).isFile()) return target;
  const index = path.join(DIST, 'index.html');
  return fs.existsSync(index) ? index : null;
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

  if (url.pathname === '/api/health') {
    sendJson(response, 200, { ok: true, service: 'printfarm-os', platform: process.platform });
    return;
  }

  if (url.pathname === '/api/scan') {
    try {
      const result = await scanLan({});
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, 500, {
        ok: false,
        error: error instanceof Error ? error.message : 'Scan failed',
        scannedAt: new Date().toISOString(),
        durationMs: 0,
        networks: [],
        printers: [],
      });
    }
    return;
  }

  if (url.pathname === '/api/probe') {
    try {
      const result = await probePrinter(url.searchParams.get('url') || '');
      sendJson(response, result.ok ? 200 : 404, result);
    } catch (error) {
      sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : 'Probe failed' });
    }
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const filePath = staticFile(url.pathname);
  if (!filePath) {
    response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('PrintFarm OS build not found. Run `npm run build` first.');
    return;
  }
  serveFile(response, filePath);
});

server.listen(PORT, HOST, () => {
  console.log(`[printfarm] serving ${DIST} on http://${HOST}:${PORT}`);
  console.log('[printfarm] LAN discovery enabled — cameras load directly from your printers');
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
