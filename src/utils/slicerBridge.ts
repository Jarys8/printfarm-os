import type { BridgeJob } from '../types/bridge';
import type { FarmState, FilamentSpool, PrintOrder, Printer } from '../types/farm';
import { computeQuote } from './calculations';
import { formatDuration, formatGrams, formatMoney, machineDepreciation, round, uid } from './format';
import { nextOrderNumber } from './orders';

export interface SlicerImportResult {
  order: PrintOrder | null;
  message: string;
  detail?: string;
  kind: 'success' | 'info' | 'warn';
}

/** Orca may run its hook more than once for the same slice (export + send). */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

const normalize = (value: string | null | undefined): string =>
  (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function printerMatches(machine: string | undefined, printer: Printer): boolean {
  const target = normalize(machine);
  if (target.length < 5) return false;
  const model = normalize(printer.model);
  const name = normalize(printer.name);
  return (model.length >= 5 && target.includes(model)) || (name.length >= 5 && target.includes(name));
}

/** Same model first, then any free machine, then anything compatible. */
export function pickPrinter(job: BridgeJob, printers: Printer[]): Printer | null {
  const compatible = printers.filter((p) => (job.technology === 'resin' ? p.technology === 'resin' : p.technology !== 'resin'));
  const pool = compatible.length ? compatible : printers;
  if (!pool.length) return null;

  const matched = pool.filter((p) => printerMatches(job.machine, p));
  if (matched.length) return matched.find((p) => p.status === 'idle') ?? matched[0];
  return (
    pool.find((p) => p.status === 'idle') ??
    pool.find((p) => p.status === 'bed_clearing') ??
    pool.find((p) => p.status !== 'maintenance') ??
    pool[0]
  );
}

/** The spool loaded in the printer wins, then the fullest spool of the same material. */
export function pickSpool(job: BridgeJob, printer: Printer | null, spools: FilamentSpool[]): FilamentSpool | null {
  const loaded = printer ? spools.find((s) => s.id === printer.loadedSpoolId) : undefined;
  const material = normalize(job.material).toUpperCase().replace(/\s+/g, '-');
  if (loaded && (loaded.material === material || loaded.remainingGrams >= job.grams)) return loaded;

  const candidates = spools
    .filter((s) => s.material === material && s.remainingGrams > 0)
    .sort((a, b) => b.remainingGrams - a.remainingGrams);
  return candidates[0] ?? loaded ?? null;
}

export function slicerImportKey(job: BridgeJob): string {
  return `${job.fileName}|${job.grams}|${job.seconds}`;
}

/**
 * Turns one slicer event into a production order that is already printing, so the
 * printer shows the running countdown and "Print marked done" deducts the filament.
 */
export function importSlicerJob(job: BridgeJob, state: FarmState): SlicerImportResult {
  const grams = Math.max(0, round(job.grams, 1));
  const seconds = Math.max(0, Math.round(job.seconds));
  if (!grams && !seconds) {
    return {
      order: null,
      kind: 'warn',
      message: 'Sliced file had no readable metadata',
      detail: `${job.fileName} — set the print time and filament weight on the order manually.`,
    };
  }

  const key = slicerImportKey(job);
  const duplicate = state.orders.some(
    (order) =>
      order.importKey === key && Date.now() - new Date(order.createdAt).getTime() < DUPLICATE_WINDOW_MS,
  );
  if (duplicate) {
    return {
      order: null,
      kind: 'info',
      message: 'Sliced file already imported',
      detail: `${job.partName} is already running in this farm.`,
    };
  }

  const printer = pickPrinter(job, state.printers);
  const spool = pickSpool(job, printer, state.spools);
  const hours = seconds > 0 ? Math.max(0.05, seconds / 3600) : Math.max(0.05, round(grams / 18, 2));

  const quote = computeQuote({
    quantity: 1,
    printTimeHours: hours,
    filaments: [{ spoolId: spool?.id ?? null, label: spool?.colorName ?? 'Material', grams, costPerKg: spool?.costPerKg ?? 0 }],
    wastePct: state.settings.failureBuffer,
    printer: printer ? { powerDrawW: printer.powerDrawW, depreciationPerHour: machineDepreciation(printer) } : null,
    electricityRate: state.settings.electricityRate,
    laborMinutes: 0,
    laborRate: state.settings.laborRate,
    hardwareCost: 0,
    markupPct: state.settings.defaultMarkup,
    pricingMode: 'markup',
    rush: false,
    taxRate: state.settings.taxRate,
    volumeDiscountPct: 0,
  });

  const now = new Date();
  const endsAt = new Date(now.getTime() + hours * 3600_000);
  const notes = [job.notes.filter(Boolean).join(' · '), `${job.source} · ${job.fileName}`].filter(Boolean).join(' · ');

  const order: PrintOrder = {
    id: uid('order'),
    orderNumber: nextOrderNumber(state.orders),
    clientName: 'Internal job',
    clientContact: '',
    partName: job.partName || 'Sliced part',
    quantity: 1,
    printedQty: 0,
    status: 'printing',
    dueDate: endsAt.toISOString(),
    createdAt: now.toISOString(),
    printerId: printer?.id ?? null,
    filaments: spool && grams > 0 ? [{ spoolId: spool.id, grams }] : [],
    slicer: {
      layerHeight: job.layerHeight ?? 0.2,
      infill: Number.parseInt(job.infill ?? '', 10) || 0,
      nozzle: job.nozzle ?? 0.4,
      material: (spool?.material ?? job.material ?? 'PLA') as PrintOrder['slicer']['material'],
    },
    unitPrice: quote.unitPrice,
    totalPrice: quote.totalClient,
    paymentStatus: 'unpaid',
    rush: false,
    volumeDiscountPct: 0,
    hoursPerUnit: round(hours, 2),
    laborMinutes: 0,
    notes,
    costSnapshot: {
      unitCost: quote.unitCost,
      totalCost: quote.totalCost,
      profit: quote.profit,
      margin: quote.margin,
    },
    importKey: key,
  };

  const destination = printer ? printer.name : 'no free printer';
  const materialNote = spool ? `${spool.brand} ${spool.colorName}` : 'no spool linked — price uses custom cost';
  const money = (value: number) => formatMoney(value, state.settings.currency);

  return {
    order,
    kind: 'success',
    message: `${order.orderNumber} · ${order.partName}`,
    detail: [
      `${formatGrams(grams)} ${materialNote}`,
      formatDuration(seconds || Math.round(hours * 3600)),
      `→ ${destination}`,
      `cost ${money(quote.unitCost)} · price ${money(order.totalPrice)}`,
    ].join(' · '),
  };
}
