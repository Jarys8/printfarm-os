import { useEffect, useState } from 'react';
import { CameraOff, Expand, RefreshCw } from 'lucide-react';
import type { Printer, PrinterCamera } from '../types/farm';
import { useT } from '../hooks/useT';
import { Modal, cn } from './ui';

function cacheBusted(url: string, token: number): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}_pf=${token}`;
}

/**
 * Shows an MJPEG stream or a polled snapshot. Both are plain <img> sources, so the
 * camera is loaded by the browser directly from the printer and no server proxy or
 * CORS setup is needed.
 */
export function CameraView({
  camera,
  printerName,
  className,
}: {
  camera?: PrinterCamera | null;
  printerName: string;
  className?: string;
}) {
  const t = useT();
  const [status, setStatus] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [attempt, setAttempt] = useState(0);
  const [tick, setTick] = useState(() => Date.now());

  const kind = camera?.kind ?? 'mjpeg';
  const url = camera?.url ?? '';

  useEffect(() => {
    setStatus('connecting');
    setTick(Date.now());
  }, [url, kind, attempt]);

  useEffect(() => {
    if (!url || kind !== 'snapshot') return;
    const interval = window.setInterval(() => setTick(Date.now()), Math.max(500, camera?.refreshMs ?? 2000));
    return () => window.clearInterval(interval);
  }, [url, kind, camera?.refreshMs]);

  useEffect(() => {
    if (status !== 'connecting' || !url) return;
    const timer = window.setTimeout(() => {
      setStatus((current) => (current === 'connecting' ? 'error' : current));
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [status, url, attempt]);

  if (!url) {
    return (
      <div
        className={cn(
          'flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-line bg-raised/40 px-3 text-center text-[10px] text-muted',
          className,
        )}
      >
        <CameraOff size={18} />
        <span>{t('No camera configured')}</span>
      </div>
    );
  }

  const source = kind === 'snapshot' ? cacheBusted(url, tick) : url;

  return (
    <div className={cn('relative overflow-hidden rounded-lg bg-black', className)}>
      {kind === 'iframe' ? (
        <iframe
          key={`camera-frame-${attempt}`}
          src={url}
          title={`${printerName} ${t('camera')}`}
          allow="autoplay; fullscreen; picture-in-picture"
          referrerPolicy="no-referrer"
          onLoad={() => setStatus('live')}
          className="h-full w-full border-0"
        />
      ) : (
        <img
          key={kind === 'snapshot' ? source : 'live-stream'}
          src={source}
          alt={`${printerName} ${t('camera')}`}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setStatus('live')}
          onError={() => setStatus('error')}
          className={cn(
            'h-full w-full object-contain transition-opacity duration-300',
            status === 'error' ? 'opacity-0' : 'opacity-100',
          )}
        />
      )}

      {status === 'connecting' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-white/80" />
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/85 px-3 text-center">
          <CameraOff size={18} className="text-rose-400" />
          <p className="text-[10px] font-medium text-white/90">{t('Camera offline')}</p>
          <p className="line-clamp-2 break-all font-mono text-[9px] text-white/50">{url}</p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="mt-0.5 inline-flex items-center gap-1 rounded border border-white/20 px-2 py-0.5 text-[10px] text-white/80 transition-colors hover:border-white/40 hover:text-white"
          >
            <RefreshCw size={10} /> {t('Retry')}
          </button>
        </div>
      )}

      {status === 'live' && (
        <span className="pointer-events-none absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white/85">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> {t('Live')}
        </span>
      )}
    </div>
  );
}

/** Fleet-card thumbnail with a click-to-enlarge view; renders nothing without a camera. */
export function CameraTile({ printer, className }: { printer: Printer; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const camera = printer.camera;

  if (!camera?.url) return null;

  return (
    <>
      <div className={cn('relative mt-3 overflow-hidden rounded-lg border border-line bg-black', className)}>
        <CameraView camera={camera} printerName={printer.name} className="aspect-video w-full" />
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t('Open camera')}
          className="absolute right-1.5 top-1.5 rounded bg-black/55 p-1 text-white/80 transition-colors hover:text-white"
        >
          <Expand size={12} />
        </button>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={printer.name}
        subtitle={camera.label || t('Camera preview')}
        size="xl"
      >
        <CameraView camera={camera} printerName={printer.name} className="aspect-video w-full" />
        <p className="mt-2 break-all font-mono text-[10px] text-muted">{camera.url}</p>
      </Modal>
    </>
  );
}
