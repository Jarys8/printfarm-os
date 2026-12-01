'use strict';

const fs = require('node:fs');
const path = require('node:path');

const HEAD_BYTES = 256 * 1024;
const TAIL_BYTES = 128 * 1024;

const DENSITY = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21, 'PA-CF': 1.18, PC: 1.2, Resin: 1.1 };

/** Reads the slicer metadata block: Orca/Bambu keep it at the top, PrusaSlicer at the bottom. */
function readMetadataText(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const headSize = Math.min(size, HEAD_BYTES);
    const head = Buffer.alloc(headSize);
    fs.readSync(fd, head, 0, headSize, 0);
    let tail = '';
    if (size > headSize) {
      const tailSize = Math.min(size - headSize, TAIL_BYTES);
      const buffer = Buffer.alloc(tailSize);
      fs.readSync(fd, buffer, 0, tailSize, size - tailSize);
      tail = buffer.toString('utf8');
    }
    return `${head.toString('utf8')}\n${tail}`;
  } finally {
    fs.closeSync(fd);
  }
}

function escapePattern(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function grabMeta(text, keys) {
  for (const key of keys) {
    const re = new RegExp(`;\\s*${escapePattern(key)}\\s*[=:]\\s*([^\\r\\n]+)`, 'i');
    const match = text.match(re);
    if (match && match[1].trim()) return match[1].trim();
  }
  return null;
}

/** Same as grabMeta but stops at ';' — Orca packs several timings into one comment line. */
function grabTime(text, keys) {
  for (const key of keys) {
    const re = new RegExp(`;\\s*${escapePattern(key)}\\s*[=:]\\s*([^;\\r\\n]+)`, 'i');
    const match = text.match(re);
    if (match && match[1].trim()) return match[1].trim();
  }
  return null;
}

function parseTimeToSeconds(raw) {
  if (!raw) return 0;
  const text = String(raw).trim();
  if (!text) return 0;
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(parseFloat(text));

  let total = 0;
  let matched = false;
  const patterns = [
    [/(\d+(?:\.\d+)?)\s*d(?:ays?)?\b/i, 86400],
    [/(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\b/i, 3600],
    [/(\d+(?:\.\d+)?)\s*m(?:in(?:utes?)?)?\b(?!s)/i, 60],
    [/(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\b/i, 1],
  ];
  for (const [re, multiplier] of patterns) {
    const match = text.match(re);
    if (match) {
      total += parseFloat(match[1]) * multiplier;
      matched = true;
    }
  }
  return matched ? Math.round(total) : 0;
}

function normalizeMaterial(raw) {
  if (!raw) return 'PLA';
  const upper = String(raw).toUpperCase().replace(/\s+/g, '');
  if (/PAHT.?CF|PA.?CF|NYLON.?CF|PA6.?CF/.test(upper)) return 'PA-CF';
  if (upper.includes('PETG')) return 'PETG';
  if (upper.includes('ASA')) return 'ASA';
  if (upper.includes('ABS')) return 'ABS';
  if (upper.includes('TPU') || upper.includes('FLEX')) return 'TPU';
  if (upper.includes('RESIN')) return 'Resin';
  if (upper.includes('PC')) return 'PC';
  if (upper.includes('PLA')) return 'PLA';
  return 'PLA';
}

function gramsFromMeters(meters, material) {
  if (!Number.isFinite(meters) || meters <= 0) return 0;
  const radiusCm = 1.75 / 10 / 2;
  const volumeCm3 = meters * 100 * Math.PI * radiusCm * radiusCm;
  return volumeCm3 * (DENSITY[normalizeMaterial(material)] ?? 1.24);
}

function firstNumber(raw) {
  if (!raw) return null;
  const match = String(raw).match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return null;
  const value = parseFloat(match[0].replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

/** "Dragon_support_0.20mm_Standard_PLA_1h2m.gcode" → "Dragon support". */
function cleanPartName(filePath) {
  const base = path.basename(filePath).replace(/\.(gcode|gco|g)$/i, '');
  const segments = base.split(/[_\s]+/).filter(Boolean);
  const cut = segments.findIndex((segment) => /^\d+(?:[.,]\d+)?mm$/i.test(segment));
  const head = cut > 0 ? segments.slice(0, cut) : segments;
  return head.join(' ').replace(/\s+/g, ' ').trim() || 'Sliced part';
}

function detectSource(text) {
  if (/OrcaSlicer/i.test(text)) return 'OrcaSlicer';
  if (/BambuStudio|Bambu Studio/i.test(text)) return 'Bambu Studio';
  if (/PrusaSlicer/i.test(text)) return 'PrusaSlicer';
  if (/Cura_SteamEngine|Ultimaker Cura/i.test(text)) return 'Cura';
  if (/Simplify3D/i.test(text)) return 'Simplify3D';
  return 'Slicer';
}

/**
 * Extracts what PrintFarm OS needs from a sliced G-code file.
 * Only the header/footer metadata is read, so a 200 MB file is parsed instantly.
 */
function parseGcodeFile(filePath) {
  const text = readMetadataText(filePath);
  const source = detectSource(text);
  const notes = [`${source} G-code`];

  const materialRaw = grabMeta(text, ['filament_type', 'filament type']);
  const material = normalizeMaterial(materialRaw ? materialRaw.split(/[,;]/)[0] : null);

  let grams = 0;
  let filamentGrams;
  const gramsRaw = grabMeta(text, ['filament used [g]', 'total filament used [g]', 'total filament weight [g]']);
  if (gramsRaw) {
    const parts = gramsRaw
      .split(/[,;\s]+/)
      .map((part) => parseFloat(part.replace(',', '.')))
      .filter((value) => Number.isFinite(value) && value > 0);
    if (parts.length) {
      filamentGrams = parts;
      grams = parts.reduce((sum, value) => sum + value, 0);
    }
  }
  if (!grams) {
    const cm3 = firstNumber(grabMeta(text, ['filament used [cm3]', 'total filament used [cm3]']));
    if (cm3) grams = cm3 * (DENSITY[material] ?? 1.24);
  }
  if (!grams) {
    const mm = firstNumber(grabMeta(text, ['filament used [mm]', 'total filament used [mm]']));
    if (mm) grams = gramsFromMeters(mm / 1000, material);
  }
  if (!grams) {
    const meters = firstNumber(grabMeta(text, ['Filament used']));
    if (meters) grams = gramsFromMeters(meters, material);
  }
  grams = Math.round(grams * 10) / 10;

  const seconds = parseTimeToSeconds(
    grabTime(text, [
      'total estimated time',
      'model printing time',
      'estimated printing time (normal mode)',
      'estimated printing time (silent mode)',
      'estimated printing time',
      'TIME',
    ]),
  );

  const machine = (grabMeta(text, ['printer_model', 'printer_settings_id']) || '')
    .replace(/^["']|["']$/g, '')
    .split(/[;]/)[0]
    .trim();

  const layerHeight = firstNumber(grabMeta(text, ['layer_height', 'Layer height', 'LAYER_HEIGHT']));
  const nozzle = firstNumber(grabMeta(text, ['nozzle_diameter', 'nozzle diameter']));
  const infill = grabMeta(text, ['sparse_infill_density', 'fill_density']);
  const profile = grabMeta(text, ['print_settings_id']);

  if (machine) notes.push(`Sliced for ${machine}`);
  if (infill) notes.push(`Infill ${infill}`);
  if (grams && !gramsRaw) notes.push('Filament weight derived from length');
  if (seconds && !grabTime(text, ['total estimated time', 'model printing time'])) notes.push('Time from slicer estimate');

  return {
    fileName: path.basename(filePath),
    filePath,
    partName: cleanPartName(filePath),
    source,
    material,
    grams,
    seconds,
    hours: Math.round((seconds / 3600) * 100) / 100,
    layerHeight,
    nozzle,
    infill: infill || null,
    machine,
    profile: profile ? profile.replace(/^["']|["']$/g, '') : null,
    technology: material === 'Resin' ? 'resin' : 'fdm',
    filamentGrams: filamentGrams || null,
    notes,
  };
}

module.exports = { parseGcodeFile };
