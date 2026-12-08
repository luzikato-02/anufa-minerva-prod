// Fabric cord projection: maps a point across the fabric width (cm or cord number from either
// selvedge) to the creel eyelet that feeds it, and back. Ported from the "Fabric Cord Projection" tool.
//
// Side A creel feeds the LH half, side B the RH half. Counted from each selvedge, a side's cords come
// first from its outer face, then its inner face, ending at the fabric centre.

export type Face = 'AO' | 'AI' | 'BI' | 'BO';
export type Row = 'A' | 'B' | 'C' | 'D' | 'E';
export type Edge = 'LH' | 'RH';
export type CordOrder = 'straight' | 'rows';

export interface CreelType {
    ends: number;
    name: string;
    /** Holes per eyelet-board line, bottom (L1) to top. Short lines sit in the gaps of the long ones. */
    lines: number[];
    cols: number;
}

const ROWS: Row[] = ['A', 'B', 'C', 'D', 'E'];

const type = (ends: number, name: string, lines: number[]): CreelType => ({ ends, name, lines, cols: lines.reduce((a, b) => a + b, 0) });

/** Creel types, keyed by total ends at full load (confirmed from floor photos, Dec 2026). */
export const CREEL_TYPES: Record<number, CreelType> = {
    1800: type(1800, 'Standard creel', [22, 23, 22, 23]),
    1980: type(1980, 'Long creel', [16, 17, 16, 17, 16, 17]),
    2100: type(2100, 'Extra-long creel', [17, 18, 17, 18, 17, 18]),
};

/** The record's creel type: set explicitly, else guessed from standard total ends. */
export function creelTypeFor(creelType?: number | null, totalEnds?: number | null): CreelType | null {
    return CREEL_TYPES[creelType ?? -1] ?? CREEL_TYPES[totalEnds ?? -1] ?? null;
}

export const keyOf = (face: Face, column: number, row: Row) => `${face}:${column}:${row}`;
const faceOf = (side: 'A' | 'B', wall: 'outer' | 'inner'): Face => `${side}${wall === 'inner' ? 'I' : 'O'}` as Face;

export interface Eyelet {
    face: Face;
    column: number;
    row: Row;
    line: number; // 1 = bottom line of the board
    hole: number; // 1 = nearest the centre slot
    key: string;
}

export function eyeletOf(cfg: CreelType, column: number): { line: number; hole: number } | null {
    let c = 0;
    for (let i = 0; i < cfg.lines.length; i++) {
        if (column <= c + cfg.lines[i]) return { line: i + 1, hole: column - c };
        c += cfg.lines[i];
    }
    return null;
}

type Slot = { wall: 'outer' | 'inner'; row: Row; line: number; hole: number; column: number };

/** Creeling sequence for one side: index k-1 = the k-th cord from that side's selvedge. */
function buildSequence(cfg: CreelType, order: CordOrder): Slot[] {
    const cum: number[] = [];
    cfg.lines.reduce((c, n) => (cum.push(c), c + n), 0);
    const seq: Slot[] = [];
    if (order === 'rows') {
        for (const wall of ['outer', 'inner'] as const)
            for (const row of ROWS)
                for (let column = 1; column <= cfg.cols; column++) seq.push({ wall, row, column, ...eyeletOf(cfg, column)! });
        return seq;
    }
    // Straight: follow each eyelet's left-to-right position on its board so no two cords cross.
    // Lateral position j from the centre slot: even j = long lines, odd j = short lines (in the gaps).
    const maxH = Math.max(...cfg.lines);
    const longL: number[] = [], shortL: number[] = [];
    cfg.lines.forEach((n, i) => (n === maxH ? longL : shortL).push(i + 1));
    longL.reverse(); shortL.reverse(); // top line first among eyelets sharing a position
    const jMax = 2 * (maxH - 1);
    const slot = (j: number, wall: 'outer' | 'inner') => {
        const even = j % 2 === 0, hole = even ? j / 2 + 1 : (j - 1) / 2 + 1;
        for (const row of ROWS) for (const line of even ? longL : shortL) seq.push({ wall, row, line, hole, column: cum[line - 1] + hole });
    };
    for (let j = jMax; j >= 0; j--) slot(j, 'outer');
    for (let j = 0; j <= jMax; j++) slot(j, 'inner');
    return seq;
}

export interface SideLayout {
    arr: Eyelet[];
    inv: Map<string, number>; // key → cord number from this side's selvedge
}
export interface Layout {
    cfg: CreelType;
    order: CordOrder;
    A: SideLayout;
    B: SideLayout;
    nA: number;
    nB: number;
    n: number;
}

/** Loaded eyelets in cord order. Unloaded eyelets take no cord, so later cords shift up. */
export function buildLayout(cfg: CreelType, order: CordOrder, loaded: Set<string>): Layout {
    const seq = buildSequence(cfg, order);
    const mk = (side: 'A' | 'B'): SideLayout => {
        const arr: Eyelet[] = [], inv = new Map<string, number>();
        for (const s of seq) {
            const face = faceOf(side, s.wall), key = keyOf(face, s.column, s.row);
            if (!loaded.has(key)) continue;
            arr.push({ face, column: s.column, row: s.row, line: s.line, hole: s.hole, key });
            inv.set(key, arr.length);
        }
        return { arr, inv };
    };
    const A = mk('A'), B = mk('B');
    return { cfg, order, A, B, nA: A.arr.length, nB: B.arr.length, n: A.arr.length + B.arr.length };
}

export type CordPoint =
    | { mode: 'dist' | 'cord'; edge: Edge; input: number; note?: string }
    | { mode: 'eyelet'; face: Face; column: number; row: Row; note?: string };

/**
 * Fabric width in cm from the record's Specs value, which is entered in mm (e.g. 1420).
 * Values below 400 can't be a fabric width in mm, so they are taken as already in cm.
 */
export function fabricWidthCm(mm: number | null | undefined): { cm: number; assumedCm: boolean } | null {
    if (mm == null || !(mm > 0)) return null;
    return mm < 400 ? { cm: mm, assumedCm: true } : { cm: mm / 10, assumedCm: false };
}

export interface Spec { w: number; n: number; epc: number }
export const makeSpec = (w: number, n: number): Spec | null => (w > 0 && n > 0 ? { w, n, epc: n / w } : null);

export interface Resolved {
    dLH: number; cLH: number; dRH: number; cRH: number;
    eyelet?: Eyelet;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Where a point lies, from both selvedges, and its eyelet when the ends match the loaded count. */
export function resolvePoint(p: CordPoint, s: Spec, lay: Layout): Resolved | null {
    let edge: Edge, mode: 'dist' | 'cord', input: number;
    if (p.mode === 'eyelet') {
        if (s.n !== lay.n) return null;
        const a = p.face[0] === 'A';
        const c = (a ? lay.A : lay.B).inv.get(keyOf(p.face, p.column, p.row));
        if (!c) return null;
        edge = a ? 'LH' : 'RH'; mode = 'cord'; input = c;
    } else {
        ({ edge, mode, input } = p);
    }
    let d: number, c: number;
    if (mode === 'dist') {
        d = clamp(input, 0, s.w);
        c = clamp(Math.ceil(d * s.epc), 1, s.n); // the cord whose pitch contains the distance
    } else {
        c = clamp(Math.round(input), 1, s.n);
        d = (c - 0.5) / s.epc;
    }
    const other = { d: s.w - d, c: s.n - c + 1 };
    const r: Resolved = edge === 'LH' ? { dLH: d, cLH: c, dRH: other.d, cRH: other.c } : { dRH: d, cRH: c, dLH: other.d, cLH: other.c };
    if (s.n === lay.n) r.eyelet = r.cLH <= lay.nA ? lay.A.arr[r.cLH - 1] : lay.B.arr[r.cRH - 1];
    return r;
}

/** Move a point to cord cLH (counted from LH), keeping the way it was entered. */
export function placePoint(p: CordPoint, dLH: number, cLH: number, s: Spec, lay: Layout): CordPoint {
    if (p.mode !== 'eyelet') {
        if (p.mode === 'cord') return { ...p, input: p.edge === 'LH' ? cLH : s.n - cLH + 1 };
        const v = p.edge === 'LH' ? dLH : s.w - dLH;
        return { ...p, input: Math.round(clamp(v, 0, s.w) * 100) / 100 };
    }
    const e = resolvePoint({ mode: 'cord', edge: 'LH', input: cLH }, s, lay)?.eyelet;
    return e ? { ...p, face: e.face, column: e.column, row: e.row } : p;
}

/** Cord numbers from each selvedge for one eyelet, or null when it carries no cord. */
export function cordsOf(key: string, lay: Layout): { cLH: number; cRH: number } | null {
    const a = lay.A.inv.get(key);
    if (a) return { cLH: a, cRH: lay.n - a + 1 };
    const b = lay.B.inv.get(key);
    return b ? { cLH: lay.n - b + 1, cRH: b } : null;
}
