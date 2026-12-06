export interface BridgeJob {
  id: string;
  receivedAt: string;
  fileName: string;
  filePath: string;
  partName: string;
  source: string;
  material: string;
  grams: number;
  seconds: number;
  hours: number;
  layerHeight: number | null;
  nozzle: number | null;
  infill: string | null;
  machine: string;
  profile: string | null;
  technology: 'fdm' | 'resin';
  filamentGrams: number[] | null;
  notes: string[];
}

export interface BridgeStatus {
  listening: boolean;
  port: number;
  error: string | null;
  received: number;
  scriptDir: string | null;
  scriptPath: string | null;
  command: string;
}

export type DiscoveredPrinterType = 'moonraker' | 'octoprint' | 'prusalink' | 'webui';

export interface DiscoveredCamera {
  url: string;
  kind: 'mjpeg' | 'snapshot';
  label?: string;
  /** `api` came from the printer, `guess` is a documented default path. */
  source?: 'api' | 'guess';
}

export interface DiscoveredPrinter {
  id: string;
  type: DiscoveredPrinterType;
  name: string;
  address: string;
  port: number;
  url: string;
  version?: string | null;
  machine?: string | null;
  state?: string | null;
  cameras: DiscoveredCamera[];
  note?: string | null;
}

export interface NetworkScanResult {
  ok: boolean;
  error?: string;
  scannedAt: string;
  durationMs: number;
  networks: Array<{ name: string; address: string; netmask: string; hosts: number }>;
  printers: DiscoveredPrinter[];
}

export interface ProbeResult {
  ok: boolean;
  error?: string;
  printer?: DiscoveredPrinter;
}

export interface PrintFarmDesktopApi {
  platform: 'desktop';
  bridge: {
    status: () => Promise<BridgeStatus>;
    reveal: () => Promise<void>;
    onJob: (callback: (job: BridgeJob) => void) => () => void;
  };
  net: {
    scan: () => Promise<NetworkScanResult>;
    probe: (input: string) => Promise<ProbeResult>;
  };
}

declare global {
  interface Window {
    printfarm?: PrintFarmDesktopApi;
  }
}
