# Orca Slicer bridge

Orca (like PrusaSlicer) has no plugin API, but it can run any command after slicing:
**Print settings → Others → Post-processing scripts**. Orca appends the sliced G-code path
as the last argument, which is all this hook needs.

## Setup

1. Start the **PrintFarm OS desktop app** and open Settings → *Slicer bridge*.
2. Copy the command shown there (it points at `printfarm-orca.bat` in your app data folder).
3. Paste it into Orca's *Post-processing scripts* field, one line, and save the preset.
4. Slice and press **Send to print** (or Export G-code).

## What happens

- The `.bat` calls `printfarm-orca.ps1`, which POSTs `{ "file": "<gcode>" }` to
  `http://127.0.0.1:7788/api/jobs` with the `X-PrintFarm-Bridge: 1` header.
- The app reads only the G-code header/footer: filament weight, print time, material,
  layer height, nozzle, infill and target printer. No file is modified or uploaded.
- A job is created on a matching free printer with the slicer time as its countdown.
- **Mark done** on that printer deducts the grams from the spool and writes the cost to the ledger.

If the app is not running, the hook prints a note and exits 0 — slicing is never blocked.

## Manual test

```bat
curl -X POST http://127.0.0.1:7788/api/jobs ^
  -H "Content-Type: application/json" -H "X-PrintFarm-Bridge: 1" ^
  -d "{\"file\":\"C:\\path\\to\\part.gcode\"}"
```

Optional overrides for files with no readable header: `grams`, `seconds`, `material`, `printerName`.
