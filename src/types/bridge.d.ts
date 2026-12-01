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

export interface PrintFarmDesktopApi {
  platform: 'desktop';
  bridge: {
    status: () => Promise<BridgeStatus>;
    reveal: () => Promise<void>;
    onJob: (callback: (job: BridgeJob) => void) => () => void;
  };
}

declare global {
  interface Window {
    printfarm?: PrintFarmDesktopApi;
  }
}
