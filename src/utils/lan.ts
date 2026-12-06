import type { DiscoveredPrinter, NetworkScanResult, ProbeResult } from '../types/bridge';
import type { CameraKind, Printer } from '../types/farm';
import { uid } from './format';

export type ScanSupport = 'desktop' | 'server' | 'none';

/** Desktop has the scanner in the main process; the Docker server exposes it over HTTP. */
export function scanSupport(): ScanSupport {
  if (typeof window !== 'undefined' && window.printfarm?.net) return 'desktop';
  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) return 'server';
  return 'none';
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

  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
    try {
      const response = await fetch(new URL('api/scan', document.baseURI).toString(), { cache: 'no-store' });
      if (!response.ok) throw new Error(`Scan server answered ${response.status}.`);
      return (await response.json()) as NetworkScanResult;
    } catch (error) {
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

  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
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
