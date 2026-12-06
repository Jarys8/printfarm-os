import { useEffect, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, Plus, RefreshCw, Wifi } from 'lucide-react';
import { useFarm } from '../context/FarmContext';
import { useT } from '../hooks/useT';
import type { DiscoveredPrinter, NetworkScanResult } from '../types/bridge';
import { DISCOVERY_TYPE_LABEL, printerFromDiscovered, resolveScanSupport, scanNetwork, type ScanSupport } from '../utils/lan';
import { Badge, Button, Modal, cn } from './ui';

/**
 * Optional discovery: scans the home network for Moonraker/Klipper, OctoPrint and
 * PrusaLink hosts and adds them to the fleet with their camera already attached.
 * Printers without Wi-Fi are never touched — they stay manual.
 */
export function ScanNetworkModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, dispatch } = useFarm();
  const t = useT();
  const [support, setSupport] = useState<ScanSupport | 'checking'>('checking');
  const [result, setResult] = useState<NetworkScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await scanNetwork();
      setResult(next);
      if (!next.ok) setError(next.error || t('Scan failed.'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setResult(null);
    setError(null);
    setSupport('checking');
    void (async () => {
      // Only offer a scan when this page really can scan; a plain web build cannot.
      const resolved = await resolveScanSupport();
      if (!alive) return;
      setSupport(resolved);
      if (resolved !== 'none') void run();
    })();
    return () => {
      alive = false;
    };
    // Discovery should run once per opening, not on every state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const isAdded = (entry: DiscoveredPrinter) =>
    state.printers.some((printer) => printer.host === entry.url || (printer.notes ?? '').includes(entry.url));

  const add = (entry: DiscoveredPrinter) => {
    dispatch({ type: 'upsertPrinter', printer: printerFromDiscovered(entry) });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Find printers on your Wi-Fi')}
      subtitle={t('Optional — only for printers with a network connection.')}
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted">
            {result?.ok ? t('{n} hosts scanned in {s}s', { n: result.networks.reduce((sum, net) => sum + net.hosts, 0), s: (result.durationMs / 1000).toFixed(1) }) : ''}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              {t('Close')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void run()}
              disabled={busy || support === 'none' || support === 'checking'}
            >
              <RefreshCw size={13} className={busy ? 'animate-spin' : undefined} /> {t('Scan again')}
            </Button>
          </div>
        </div>
      }
    >
      {support === 'checking' ? (
        <div className="flex items-center gap-2 rounded-lg border border-line bg-raised/60 p-3 text-[11px] text-muted">
          <RefreshCw size={13} className="animate-spin" />
          <span>{t('Checking for the scan service…')}</span>
        </div>
      ) : support === 'none' ? (
        <div className="space-y-2.5">
          <div className="flex items-start gap-2 rounded-lg border border-line bg-raised/60 p-3 text-[11px] leading-relaxed text-muted">
            <Wifi size={14} className="mt-0.5 flex-shrink-0" />
            <span>{t('Discovery runs in the desktop app or the Docker/LAN server. On a phone you can still add a printer and its camera URL by hand.')}</span>
          </div>
          <div className="rounded-lg border border-line bg-raised/60 p-3 text-[11px] leading-relaxed text-muted">
            <p className="font-medium text-ink">{t('To scan from this computer:')}</p>
            <code className="mt-1.5 block break-all rounded border border-line bg-panel px-2 py-1 font-mono text-[10px] text-ink">npm run serve:lan</code>
            <p className="mt-1.5">{t('It prints a local address — open it and press Scan network there.')}</p>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="info" dot>
              {busy ? t('Scanning the local network…') : t('Scan ready')}
            </Badge>
            {(result?.networks ?? []).map((network) => (
              <Badge key={`${network.name}-${network.address}`} tone="muted">
                {network.address}/{network.netmask.split('.').filter((part) => part === '255').length === 3 ? '24' : 'lan'}
              </Badge>
            ))}
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[11px] text-rose-500 dark:text-rose-400">
              <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
              <span>{t(error)}</span>
            </div>
          )}

          {busy && !result && (
            <div className="space-y-1.5">
              {[0, 1, 2].map((row) => (
                <div key={row} className="h-12 animate-pulse rounded-lg border border-line bg-raised/40" />
              ))}
            </div>
          )}

          {result && !busy && result.printers.length === 0 && (
            <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11px] text-muted">
              {t('No printers answered. Check that they are powered on and on the same Wi-Fi.')}
            </p>
          )}

          {result && result.printers.length > 0 && (
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
              {result.printers.map((entry) => {
                const added = isAdded(entry);
                return (
                  <li key={entry.id} className="flex items-center gap-2.5 bg-raised/40 px-2.5 py-2">
                    <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md border border-line bg-panel text-maker">
                      <Wifi size={14} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold text-ink">{entry.name}</p>
                      <p className="truncate font-mono text-[10px] text-muted">
                        {entry.address}
                        {entry.port !== 80 ? `:${entry.port}` : ''} · {DISCOVERY_TYPE_LABEL[entry.type]}
                        {entry.version ? ` ${entry.version}` : ''}
                      </p>
                      {entry.note && <p className="truncate text-[9px] text-muted">{entry.note}</p>}
                    </div>
                    <div className="flex flex-shrink-0 items-center gap-1.5">
                      {entry.cameras.length > 0 ? (
                        <Badge tone="ok">
                          <Camera size={9} /> {entry.cameras.length}
                        </Badge>
                      ) : (
                        <Badge tone="muted">{t('No camera')}</Badge>
                      )}
                      <Button
                        variant={added ? 'secondary' : 'primary'}
                        size="sm"
                        disabled={added}
                        onClick={() => add(entry)}
                        className={cn(added && 'opacity-70')}
                      >
                        {added ? <CheckCircle2 size={12} /> : <Plus size={12} />}
                        {added ? t('Added') : t('Add')}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="text-[10px] leading-relaxed text-muted">
            {t('Cameras load straight from the printer. You can edit or remove a camera URL in the printer settings at any time.')}
          </p>
        </div>
      )}
    </Modal>
  );
}
