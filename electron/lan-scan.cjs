'use strict';

/**
 * Local-network printer discovery.
 *
 * Plain Node with no Electron or third-party imports, so the desktop app and the
 * Docker/LAN web server run exactly the same probing code.
 *
 * Recognises Moonraker/Klipper (with its configured webcams), OctoPrint and
 * PrusaLink, plus common web interfaces. Everything else is ignored, which keeps
 * the result list short enough to be useful.
 */

const http = require('node:http');
const os = require('node:os');

const PORTS = [7125, 80, 5000, 8080, 7126];
const MAX_BODY = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 450;
const DEFAULT_CONCURRENCY = 64;
const MAX_HOSTS = 1024;

const TYPE_LABEL = {
  moonraker: 'Moonraker',
  octoprint: 'OctoPrint',
  prusalink: 'PrusaLink',
  webui: 'Web interface',
};

/* ------------------------------------------------------------------ HTTP -- */

function httpGet(url, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    let request;
    try {
      request = http.get(
        url,
        {
          agent: false,
          timeout: timeoutMs,
          headers: {
            Accept: 'application/json,text/html;q=0.8,*/*;q=0.2',
            'User-Agent': 'PrintFarmOS-LAN-Scan/1.0',
          },
        },
        (response) => {
          const chunks = [];
          let size = 0;
          response.on('data', (chunk) => {
            size += chunk.length;
            if (size <= MAX_BODY) chunks.push(chunk);
            else {
              response.destroy();
              finish({ status: response.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') });
            }
          });
          response.on('end', () =>
            finish({ status: response.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }),
          );
          response.on('error', () => finish(null));
        },
      );
      request.on('timeout', () => {
        request.destroy();
        finish(null);
      });
      request.on('error', () => finish(null));
    } catch {
      finish(null);
    }
  });
}

async function getJson(base, path, timeoutMs) {
  const response = await httpGet(base + path, timeoutMs);
  if (!response || response.status !== 200) return { json: null, response };
  try {
    return { json: JSON.parse(response.body), response };
  } catch {
    return { json: null, response };
  }
}

/* ---------------------------------------------------------------- network -- */

function ipToInt(ip) {
  return ip.split('.').reduce((acc, part) => ((acc << 8) + (Number.parseInt(part, 10) & 255)) >>> 0, 0);
}

function intToIp(value) {
  const n = value >>> 0;
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function hostCount(address, netmask) {
  const mask = ipToInt(netmask);
  const broadcast = (ipToInt(address) | (~mask >>> 0)) >>> 0;
  const network = (ipToInt(address) & mask) >>> 0;
  return Math.max(0, broadcast - network - 1);
}

/** Host addresses of this interface, capped at the local /24 when the mask is wider. */
function hostsFor(address, netmask) {
  const ip = ipToInt(address);
  const mask = ipToInt(netmask);
  const network = (ip & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  let first = (network + 1) >>> 0;
  let last = (broadcast - 1) >>> 0;

  if (last - first > 253) {
    const base = (ip & 0xffffff00) >>> 0;
    first = (base + 1) >>> 0;
    last = (base + 254) >>> 0;
  }

  const hosts = [];
  for (let value = first; value <= last && hosts.length < 254; value += 1) {
    const candidate = intToIp(value);
    if (candidate !== address && !candidate.endsWith('.0') && !candidate.endsWith('.255')) hosts.push(candidate);
  }
  return hosts;
}

function localNetworks() {
  const networks = [];
  const interfaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      if (entry.address.startsWith('127.')) continue;
      networks.push({
        name,
        address: entry.address,
        netmask: entry.netmask || '255.255.255.0',
        hosts: hostCount(entry.address, entry.netmask || '255.255.255.0'),
      });
    }
  }
  return networks;
}

/* ------------------------------------------------------------ identification -- */

function normalizeBaseUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function rootOrigin(base) {
  try {
    const url = new URL(base);
    return `${url.protocol}//${url.hostname}`;
  } catch {
    return base;
  }
}

function absoluteUrl(from, path) {
  if (!path) return null;
  try {
    return new URL(path, from).toString();
  } catch {
    return null;
  }
}

function moonrakerVersion(json) {
  const result = json && json.result;
  if (!result || typeof result !== 'object') return null;
  if (!('klippy_state' in result) && !('moonraker_version' in result) && !('components' in result)) return null;
  return {
    version: typeof result.moonraker_version === 'string' ? result.moonraker_version : '',
    state: typeof result.klippy_state === 'string' ? result.klippy_state : '',
  };
}

function apiVersionInfo(json) {
  if (!json || typeof json.text !== 'string') return null;
  const text = json.text.trim();
  const lower = text.toLowerCase();
  if (lower.startsWith('octoprint')) return { type: 'octoprint', version: text };
  if (lower.startsWith('prusalink') || lower.startsWith('prusa')) return { type: 'prusalink', version: text };
  return null;
}

function webUiFromHtml(response) {
  if (!response || response.status !== 200 || !response.body) return null;
  const title = /<title[^>]*>([^<]{0,120})<\/title>/i.exec(response.body);
  const haystack = (title ? title[1] : response.body.slice(0, 2000)).toLowerCase();
  if (haystack.includes('mainsail')) return { type: 'webui', machine: 'Mainsail' };
  if (haystack.includes('fluidd')) return { type: 'webui', machine: 'Fluidd' };
  if (haystack.includes('octoprint')) return { type: 'octoprint', version: title ? title[1].trim() : '' };
  if (haystack.includes('prusalink')) return { type: 'prusalink', version: title ? title[1].trim() : '' };
  return null;
}

async function moonrakerDetails(base, timeoutMs) {
  const [info, webcams] = await Promise.all([
    getJson(base, '/printer/info', timeoutMs),
    getJson(base, '/server/webcams/list', timeoutMs),
  ]);

  const detail = (info.json && info.json.result) || {};
  const cameraList = (webcams.json && webcams.json.result && webcams.json.result.webcams) || [];
  const cameras = [];

  for (const webcam of Array.isArray(cameraList) ? cameraList : []) {
    if (webcam && webcam.enabled === false) continue;
    const label = webcam.name || 'Camera';
    const rawStream = webcam.stream_url || '';
    const rawSnapshot = webcam.snapshot_url || '';
    const isPage =
      webcam.service === 'iframe' ||
      webcam.service === 'webrtc' ||
      /\.html?(?:[?#]|$)/i.test(rawStream);

    // Creality and other WebRTC cameras expose a player page, not an image URL.
    if (isPage) {
      const candidates = [absoluteUrl(rootOrigin(base), rawStream), absoluteUrl(base, rawStream)].filter(Boolean);
      for (const candidate of candidates) {
        const page = await httpGet(candidate, timeoutMs);
        if (page && page.status === 200) {
          cameras.push({ url: candidate, kind: 'iframe', label, source: 'api' });
          break;
        }
      }
      continue;
    }

    const stream = absoluteUrl(base, rawStream);
    const snapshot = absoluteUrl(base, rawSnapshot);
    if (stream) {
      cameras.push({ url: stream, kind: 'mjpeg', label, source: 'api' });
    } else if (snapshot) {
      cameras.push({ url: snapshot, kind: 'snapshot', label, source: 'api' });
    }
  }

  return {
    name: typeof detail.hostname === 'string' && detail.hostname.trim() ? detail.hostname.trim() : null,
    state: typeof detail.state === 'string' ? detail.state : null,
    machine: typeof detail.software_version === 'string' ? `Klipper ${detail.software_version}` : 'Klipper',
    cameras,
  };
}

/**
 * Identifies one base URL. `htmlFallback` costs one extra request per host and is
 * only worth it while sweeping the network.
 */
async function identifyAt(base, timeoutMs, { htmlFallback = false } = {}) {
  const origin = normalizeBaseUrl(base);
  if (!origin) return null;

  const [serverInfo, apiVersion] = await Promise.all([
    getJson(origin, '/server/info', timeoutMs),
    getJson(origin, '/api/version', timeoutMs),
  ]);

  const moonraker = moonrakerVersion(serverInfo.json);
  if (moonraker) {
    const details = await moonrakerDetails(origin, timeoutMs);
    const url = new URL(origin);
    return {
      id: `moonraker:${url.hostname}:${url.port || '80'}`,
      type: 'moonraker',
      name: details.name || `Klipper @ ${url.hostname}`,
      address: url.hostname,
      port: Number(url.port) || 80,
      url: origin,
      version: moonraker.version,
      machine: details.machine,
      state: details.state,
      cameras: details.cameras,
      note: details.cameras.length ? null : 'No webcam configured in Moonraker yet.',
    };
  }

  const versioned = apiVersionInfo(apiVersion.json);
  if (versioned) {
    const url = new URL(origin);
    const cameras =
      versioned.type === 'octoprint'
        ? [
            {
              url: `${origin}/webcam/?action=stream`,
              kind: 'mjpeg',
              label: 'OctoPrint webcam',
              source: 'guess',
            },
          ]
        : [];
    return {
      id: `${versioned.type}:${url.hostname}:${url.port || '80'}`,
      type: versioned.type,
      name: versioned.version || `${TYPE_LABEL[versioned.type]} @ ${url.hostname}`,
      address: url.hostname,
      port: Number(url.port) || 80,
      url: origin,
      version: versioned.version,
      machine: null,
      state: null,
      cameras,
      note: cameras.length ? 'Camera path assumed from the OctoPrint webcam plugin.' : null,
    };
  }

  if (!htmlFallback) return null;

  const page = await httpGet(`${origin}/`, timeoutMs);
  const webUi = webUiFromHtml(page);
  if (!webUi) return null;
  const url = new URL(origin);
  return {
    id: `${webUi.type}:${url.hostname}:${url.port || '80'}`,
    type: webUi.type,
    name: webUi.version || `${TYPE_LABEL[webUi.type]} @ ${url.hostname}`,
    address: url.hostname,
    port: Number(url.port) || 80,
    url: origin,
    version: webUi.version || null,
    machine: webUi.machine || null,
    state: null,
    cameras: [],
    note: 'Web interface only — paste the camera URL in the printer settings.',
  };
}

/* ------------------------------------------------------------------- scan -- */

async function mapPool(items, worker, concurrency) {
  const results = [];
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      const value = await worker(items[index], index);
      if (value) results.push(value);
    }
  });
  await Promise.all(runners);
  return results;
}

async function probeAddress(address, timeoutMs) {
  for (const port of PORTS) {
    const base = `http://${address}:${port}`;
    const found = await identifyAt(base, timeoutMs, { htmlFallback: port === 80 });
    if (found) return found;
  }
  return null;
}

function rank(printer) {
  return { moonraker: 0, octoprint: 1, prusalink: 2, webui: 3 }[printer.type] ?? 9;
}

function numberKey(printer) {
  return ipToInt(printer.address.split('.').length === 4 ? printer.address : '0.0.0.0');
}

async function scanLan(options = {}) {
  const started = Date.now();
  const timeoutMs = Math.min(3000, Math.max(150, Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS));
  const concurrency = Math.min(256, Math.max(8, Number(options.concurrency) || DEFAULT_CONCURRENCY));

  const networks = localNetworks();
  if (!networks.length) {
    return {
      ok: false,
      error: 'No local network interface found. Connect to Wi-Fi or Ethernet and try again.',
      scannedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      networks: [],
      printers: [],
    };
  }

  const seen = new Set();
  const targets = [];
  for (const network of networks) {
    for (const host of hostsFor(network.address, network.netmask)) {
      if (seen.has(host)) continue;
      seen.add(host);
      targets.push(host);
      if (targets.length >= MAX_HOSTS) break;
    }
    if (targets.length >= MAX_HOSTS) break;
  }

  const found = await mapPool(targets, (host) => probeAddress(host, timeoutMs), concurrency);

  const byAddress = new Map();
  for (const printer of found.sort((a, b) => rank(a) - rank(b))) {
    if (!byAddress.has(printer.address)) byAddress.set(printer.address, printer);
  }

  const printers = [...byAddress.values()].sort((a, b) => numberKey(a) - numberKey(b));

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    networks,
    printers,
  };
}

async function probePrinter(input, options = {}) {
  const timeoutMs = Math.min(5000, Math.max(400, Number(options.timeoutMs) || 900));
  const base = normalizeBaseUrl(input);
  if (!base) return { ok: false, error: 'Enter a printer IP address or URL first.' };

  const candidates = [base];
  const url = new URL(base);
  if (!url.port && !/:\d+$/.test(String(input).replace(/\/+$/, ''))) candidates.push(`${base}:7125`);

  for (const candidate of candidates) {
    const printer = await identifyAt(candidate, timeoutMs, { htmlFallback: true });
    if (printer) return { ok: true, printer };
  }

  return { ok: false, error: `Nothing answered at ${base}. Check the IP and that the printer is awake.` };
}

module.exports = {
  scanLan,
  probePrinter,
  localNetworks,
  hostsFor,
  normalizeBaseUrl,
  identifyAt,
};
