// Bulk-fill a creel record's custom batch fields from a sheet: header row
// ["Batch No", "Field 1", "Field 2", ...], one row per batch.

export const MAX_FIELDS = 20;
export const MAX_FIELD_NAME = 50;
export const MAX_FIELD_VALUE = 255;

interface WithCustom { batch: string; custom?: Record<string, string> }

export type FieldSheetResult<T> =
    | { ok: true; rows: T[]; fields: string[]; updated: number; unmatched: string[] }
    | { ok: false; error: string };

const pad = (n: number) => String(n).padStart(2, '0');
// Date cells (read with cellDates) become YYYY-MM-DD so they sort and match the way people type them.
const norm = (s: unknown) => s instanceof Date
    ? `${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`
    : String(s ?? '').trim();
const key = (s: unknown) => norm(s).toUpperCase();

/** `aoa` is the sheet as rows of cells (SheetJS sheet_to_json with header: 1). Empty cells leave existing values alone. */
export function applyFieldSheet<T extends WithCustom>(rows: T[], fields: string[], aoa: unknown[][]): FieldSheetResult<T> {
    const header = (aoa[0] ?? []).map(norm);
    const batchCol = header.findIndex((h) => ['BATCH NO', 'BATCH NO.', 'BATCH'].includes(h.toUpperCase()));
    if (batchCol === -1) return { ok: false, error: 'No "Batch No" column found in the first row.' };

    const cols = header
        .map((name, i) => ({ name, i }))
        .filter(({ name, i }) => i !== batchCol && name !== '');
    if (cols.length === 0) return { ok: false, error: 'No field columns found next to "Batch No".' };

    const long = cols.find((c) => c.name.length > MAX_FIELD_NAME);
    if (long) return { ok: false, error: `Field name "${long.name.slice(0, 20)}…" is longer than ${MAX_FIELD_NAME} characters.` };

    const nextFields = [...fields, ...cols.map((c) => c.name).filter((n, i, all) => !fields.includes(n) && all.indexOf(n) === i)];
    if (nextFields.length > MAX_FIELDS) return { ok: false, error: `A record can have at most ${MAX_FIELDS} fields; this file would make ${nextFields.length}.` };

    const byBatch = new Map<string, number>();
    rows.forEach((r, i) => byBatch.set(key(r.batch), i));

    const next = rows.map((r) => ({ ...r, custom: { ...r.custom } }));
    const touched = new Set<number>();
    const unmatched: string[] = [];

    for (const line of aoa.slice(1)) {
        const batch = norm(line[batchCol]);
        if (!batch) continue;
        const idx = byBatch.get(key(batch));
        if (idx === undefined) { unmatched.push(batch); continue; }
        for (const { name, i } of cols) {
            const value = norm(line[i]).slice(0, MAX_FIELD_VALUE);
            if (value !== '') { next[idx].custom[name] = value; touched.add(idx); }
        }
    }

    return { ok: true, rows: next, fields: nextFields, updated: touched.size, unmatched };
}

// ── Legend grouping ──────────────────────────────────────────────────────────

export const BLANK_GROUP = '(blank)';

interface Pos { side: string; column: number; row: string }
interface LegendBatch { batch: string; custom?: Record<string, string>; positions: Pos[] }

export interface BobbinCount { loaded: number; finished: number }

/** Loaded and finished-early bobbins per batch. A position claimed by several batches counts for the first, as the 3D view draws it. */
export function countBobbins(batches: LegendBatch[], finished: Pos[]): Map<string, BobbinCount> {
    const k = (p: Pos) => `${p.side}:${p.column}:${p.row}`;
    const done = new Set(finished.map(k));
    const claimed = new Set<string>();
    const out = new Map<string, BobbinCount>();
    for (const b of batches) {
        const c = out.get(b.batch) ?? { loaded: 0, finished: 0 };
        for (const p of b.positions) {
            const key = k(p);
            if (claimed.has(key)) continue;
            claimed.add(key);
            c.loaded++;
            if (done.has(key)) c.finished++;
        }
        out.set(b.batch, c);
    }
    return out;
}

export interface BatchGroup { value: string; batches: string[]; loaded: number; finished: number }

/** Batches grouped by one custom field's value, sorted naturally; batches without a value go in a last "(blank)" group. */
export function groupBatches(batches: LegendBatch[], field: string, counts: Map<string, BobbinCount>): BatchGroup[] {
    const map = new Map<string, BatchGroup>();
    for (const b of batches) {
        const value = (b.custom?.[field] ?? '').trim() || BLANK_GROUP;
        const g = map.get(value) ?? { value, batches: [], loaded: 0, finished: 0 };
        const c = counts.get(b.batch);
        g.batches.push(b.batch);
        g.loaded += c?.loaded ?? 0;
        g.finished += c?.finished ?? 0;
        map.set(value, g);
    }
    return [...map.values()].sort((a, b) =>
        a.value === BLANK_GROUP ? 1 : b.value === BLANK_GROUP ? -1 : a.value.localeCompare(b.value, undefined, { numeric: true }),
    );
}
