import type { DiscoveredPrinter, NetworkScanResult, ProbeResult } from '../types/bridge';
import type { CameraKind, Printer } from '../types/farm';
import { uid } from './format';

export type ScanSupport = 'desktop' | 'server' | 'none';

const NOT_SERVED =
  'This page is served as a plain web app, so it has no access to your Wi-Fi. Start the LAN server with "npm run serve:lan" (or install the desktop app), open the page it prints and scan again.';

function isHttpOrigin(): boolean {
  return typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol);
}

/** Cheap synchronous guess for rendering; use resolveScanSupport() before scanning. */
export function scanSupport(): ScanSupport {
  if (typeof window !== 'undefined' && window.printfarm?.net) return 'desktop';
  if (isHttpOrigin()) return 'server';
  return 'none';
}

/** True only when the page really is served by the PrintFarm OS LAN server. */
export async function hasScanServer(timeoutMs = 2500): Promise<boolean> {
  if (typeof window === 'undefined' || !isHttpOrigin()) return false;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(new URL('api/health', document.baseURI).toString(), {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { service?: string } | null;
    return data?.service === 'printfarm-os';
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Resolves what this build can really do, so the UI never promises a scan it cannot run. */
export async function resolveScanSupport(): Promise<ScanSupport> {
  if (typeof window !== 'undefined' && window.printfarm?.net) return 'desktop';
  if (!isHttpOrigin()) return 'none';
  return (await hasScanServer()) ? 'server' : 'none';
}

function emptyScan(error: string): NetworkScanResult {
  return { ok: false, error, scannedAt: new Date().toISOString(), durationMs: 0, networks: [], printers: [] };
}

export async function scanNetwork(): Promise<NetworkScanResult> {
  const desktop = typeof window !== 'undefined' ? window.printfarm?.net : undefined;
  if (desktop) {
    try {
      return await desktop.scan();
    } catch (error) {
      return emptyScan(error instanceof Error ? error.message : 'Network scan failed.');
    }
  }

  if (isHttpOrigin()) {
    try {
      const response = await fetch(new URL('api/scan', document.baseURI).toString(), { cache: 'no-store' });
      if (!response.ok) throw new Error(`The scan server answered ${response.status}.`);
      const type = response.headers.get('content-type') ?? '';
      if (!type.includes('json')) throw new Error(NOT_SERVED);
      return (await response.json()) as NetworkScanResult;
    } catch (error) {
      if (error instanceof SyntaxError) return emptyScan(NOT_SERVED);
      return emptyScan(
        error instanceof Error
          ? error.message
          : 'The scan server is unreachable. Start the Docker/LAN server to discover printers.',
      );
    }
  }

  return emptyScan('Network scan needs the desktop app or the Docker/LAN server.');
}

export async function probePrinterHost(input: string): Promise<ProbeResult> {
  const desktop = typeof window !== 'undefined' ? window.printfarm?.net : undefined;
  if (desktop) {
    try {
      return await desktop.probe(input);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Probe failed.' };
    }
  }

  if (isHttpOrigin()) {
    try {
      const url = new URL('api/probe', document.baseURI);
      url.searchParams.set('url', input);
      const response = await fetch(url.toString(), { cache: 'no-store' });
      return (await response.json()) as ProbeResult;
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'The scan server is unreachable.' };
    }
  }

  return { ok: false, error: 'Camera auto-detect needs the desktop app or the Docker/LAN server.' };
}

export const DISCOVERY_TYPE_LABEL: Record<DiscoveredPrinter['type'], string> = {
  moonraker: 'Moonraker',
  octoprint: 'OctoPrint',
  prusalink: 'PrusaLink',
  webui: 'Web interface',
};

/** Turns a discovered host into a fleet printer, keeping its camera when found. */
export function printerFromDiscovered(entry: DiscoveredPrinter): Printer {
  const camera = entry.cameras[0];
  return {
    id: uid('printer'),
    technology: 'fdm',
    name: entry.name || `Printer ${entry.address}`,
    model: entry.machine || DISCOVERY_TYPE_LABEL[entry.type],
    buildVolume: '—',
    powerDrawW: 350,
    purchasePrice: 0,
    lifespanHours: 5000,
    nozzle: entry.type === 'moonraker' ? 'Klipper toolhead' : '0.4 mm',
    totalHours: 0,
    status: 'idle',
    currentJob: null,
    loadedSpoolId: null,
    maintenanceTasks: [],
    notes: `Discovered on the local network at ${entry.url}.`,
    acquiredAt: null,
    camera: camera
      ? { url: camera.url, kind: camera.kind as CameraKind, label: camera.label ?? 'Camera' }
      : null,
    host: entry.url,
  };
}

/** Accepts "192.168.1.50", "host:8080" and full URLs, adding the scheme if needed. */
export function normalizeCameraUrl(input: string): string {
  const raw = input.trim();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    return new URL(withScheme).toString();
  } catch {
    return raw;
  }
}
