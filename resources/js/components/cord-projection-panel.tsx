import { type BatchPosition } from '@/components/creel-3d-viewer';
import { Field, Segmented } from '@/components/creel-controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
    type CordOrder, type CordPoint, type CreelType, type Edge, type Face, type Layout, type Resolved, type Row, type Spec,
    buildLayout, eyeletOf, keyOf, makeSpec, placePoint, resolvePoint,
} from '@/lib/cord-projection';
import { loadFromLocalStorage, saveToLocalStorage } from '@/lib/localStorage';
import { TriangleAlert, X } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';

const POINT_COLORS = ['#c2410c', '#1f6f8b', '#7c5cbf', '#2f8f5b', '#b8860b', '#c0397a'];
const FE_COLOR = '#f59e0b';
const SIDE_A = '#1f6f8b';
const SIDE_B = '#c2410c';
const FACES: Face[] = ['AO', 'AI', 'BI', 'BO'];
const ROWS: Row[] = ['A', 'B', 'C', 'D', 'E'];

interface Saved { points: CordPoint[]; order: CordOrder; width: string; ends: string }

const f1 = (v: number) => v.toFixed(1);
const f2 = (v: number) => v.toFixed(2);
const label = (e: { face: Face; column: number; row: Row }) => `${e.face} ${e.column}${e.row}`;
const toPos = (e: { face: Face; column: number; row: Row }): BatchPosition => ({ side: e.face, column: e.column, row: e.row });
// Which way a face's half of the board extends from the centre slot, viewed from the loom: -1 left, +1 right.
const dirOf = (face: Face) => (face === 'AO' || face === 'BI' ? -1 : 1);

function niceStep(w: number) {
    const raw = w / 10, p = Math.pow(10, Math.floor(Math.log10(raw)));
    return [1, 2, 5, 10].map((m) => m * p).find((st) => st >= raw)!;
}

/**
 * Fabric cord projection: locate a point across the fabric width, find its cord number from either
 * selvedge, and trace it to the creel eyelet and yarn batch of the open record.
 */
export function CordProjectionPanel({
    recordId, cfg, loaded, owner, colors, finished, width: recordWidth, totalEnds, beyond, onFocus, onLayout, onOpenSpecs, onClose,
}: {
    recordId: number;
    cfg: CreelType | null;
    /** Keys (`AO:12:C`) of loaded positions within the creel's columns. */
    loaded: Set<string>;
    /** Batch feeding each loaded position. */
    owner: Map<string, string>;
    colors: Map<string, string>;
    /** Finished-early metres per position key. */
    finished: Map<string, number>;
    /** Fabric width from Specs (GF, else DF), converted from mm. */
    width: { cm: number; assumedCm: boolean } | null;
    totalEnds: number | null;
    /** Assigned positions past the creel's last column (they carry no cord). */
    beyond: number;
    onFocus: (pos: BatchPosition | null) => void;
    onLayout: (layout: Layout | null) => void;
    onOpenSpecs: () => void;
    onClose: () => void;
}) {
    const storeKey = `creel-projection:${recordId}`;
    const [saved, setSaved] = useState<Saved>(() => ({ points: [], order: 'straight', width: '', ends: '', ...loadFromLocalStorage<Partial<Saved>>(storeKey, {}) }));
    const [sel, setSel] = useState(0);
    const [viewBoard, setViewBoard] = useState<{ side: 'A' | 'B'; row: Row } | null>(null);
    useEffect(() => saveToLocalStorage(storeKey, saved), [storeKey, saved]);

    const { points, order } = saved;
    const update = (patch: Partial<Saved>) => setSaved((s) => ({ ...s, ...patch }));
    const setPoints = (fn: (p: CordPoint[]) => CordPoint[]) => setSaved((s) => ({ ...s, points: fn(s.points) }));

    const layout = useMemo(() => (cfg ? buildLayout(cfg, order, loaded) : null), [cfg, order, loaded]);
    useEffect(() => { onLayout(layout); }, [layout, onLayout]);
    useEffect(() => () => onLayout(null), [onLayout]);

    const widthCm = recordWidth?.cm ?? null;
    const width = saved.width !== '' ? parseFloat(saved.width) : (widthCm ?? NaN);
    const ends  = saved.ends !== '' ? parseInt(saved.ends) : (totalEnds ?? layout?.n ?? NaN);
    const spec  = makeSpec(width, ends);

    const resolved = useMemo(
        () => (spec && layout ? points.map((p) => resolvePoint(p, spec, layout)) : []),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- spec is derived from width/ends
        [points, width, ends, layout],
    );
    const selIdx = Math.min(sel, points.length - 1);
    const focused = resolved[selIdx]?.eyelet;

    // Ring the selected point's bobbin in 3D.
    const focusKey = focused?.key ?? null;
    useEffect(() => { onFocus(focused ? toPos(focused) : null); }, [focusKey]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => () => onFocus(null), [onFocus]);

    if (!cfg || !layout) {
        return (
            <PanelShell onClose={onClose}>
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
                    <p>This record has no creel type, so its eyelet boards are unknown.</p>
                    <Button size="sm" onClick={onOpenSpecs}>Set creel type in Specs</Button>
                </div>
            </PanelShell>
        );
    }

    const board = viewBoard ?? (focused ? { side: focused.face[0] as 'A' | 'B', row: focused.row } : null);
    const movePoint = (i: number, dLH: number, cLH: number) => {
        if (!spec) return;
        setPoints((ps) => ps.map((p, j) => (j === i ? placePoint(p, dLH, cLH, spec, layout) : p)));
    };

    return (
        <PanelShell onClose={onClose}>
            <div className="flex flex-wrap items-end gap-x-5 gap-y-2 border-b border-border px-4 py-2.5">
                <Readout label="Creel type">
                    <button type="button" onClick={onOpenSpecs} className="underline-offset-2 hover:underline" title="Change in Specs">
                        {cfg.ends} ends · {cfg.cols} col
                    </button>
                </Readout>
                <Field label="Width (cm)">
                    <Input type="number" step="0.1" min="1" className="h-7 w-20 font-mono text-xs" value={saved.width !== '' ? saved.width : (widthCm ?? '')} placeholder="142"
                        onChange={(e) => update({ width: e.target.value })} />
                </Field>
                <Field label="Total ends">
                    <Input type="number" step="1" min="1" className="h-7 w-20 font-mono text-xs" value={saved.ends !== '' ? saved.ends : (totalEnds ?? layout.n)}
                        onChange={(e) => update({ ends: e.target.value })} />
                </Field>
                <Readout label="Ends / cm">{spec ? f2(spec.epc) : '–'}</Readout>
                <Readout label="Cord pitch">{spec ? `${(10 / spec.epc).toFixed(3)} mm` : '–'}</Readout>
                <Readout label="Loaded">{layout.n} <span className="text-muted-foreground">· A {layout.nA} · B {layout.nB}</span></Readout>
                <Field label="Order">
                    <Select value={order} onValueChange={(v) => update({ order: v as CordOrder })}>
                        <SelectTrigger className="h-7 w-auto text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="straight">Straight, no crossing</SelectItem>
                            <SelectItem value="rows">Row by row</SelectItem>
                        </SelectContent>
                    </Select>
                </Field>
            </div>

            {(spec && spec.n !== layout.n) || beyond > 0 || (saved.width === '' && recordWidth?.assumedCm) ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-amber-500/10 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-300">
                    {spec && spec.n !== layout.n && (
                        <span className="flex items-center gap-1.5">
                            <TriangleAlert className="size-3.5" />
                            {layout.n} bobbins are loaded but total ends is {spec.n}; tracing to the creel needs the two to match.
                            <Button size="sm" variant="outline" className="h-6 text-xs" onClick={() => update({ ends: String(layout.n) })}>Use {layout.n} ends</Button>
                        </span>
                    )}
                    {saved.width === '' && recordWidth?.assumedCm && <span>The width in Specs ({recordWidth.cm}) is too small to be mm, so it's read as cm. Enter it in mm in Specs to clear this.</span>}
                    {beyond > 0 && <span>{beyond} assigned position{beyond !== 1 ? 's are' : ' is'} past column {cfg.cols} and carr{beyond !== 1 ? 'y' : 'ies'} no cord.</span>}
                </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                <PointForm cfg={cfg} spec={spec} layout={layout} onAdd={(p) => { setPoints((ps) => [...ps, p]); setSel(points.length); setViewBoard(null); }} />

                {spec ? (
                    <>
                        <FabricStrip spec={spec} layout={layout} owner={owner} colors={colors} finished={finished} resolved={resolved} sel={selIdx}
                            onSelect={(i) => { setSel(i); setViewBoard(null); }} onMove={movePoint} />
                        <LiveReadout r={resolved[selIdx]} i={selIdx} owner={owner} colors={colors} finished={finished} />
                    </>
                ) : (
                    <p className="py-6 text-center text-sm text-muted-foreground">Enter a fabric width and total ends above zero.</p>
                )}

                <div className="mt-3 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <PointsTable points={points} resolved={resolved} sel={selIdx} owner={owner} colors={colors} finished={finished} spec={spec} layout={layout}
                        onSelect={(i) => { setSel(i); setViewBoard(null); }}
                        onDelete={(i) => { setPoints((ps) => ps.filter((_, j) => j !== i)); if (sel >= i && sel > 0) setSel(sel - 1); }} />
                    <EyeletBoard cfg={cfg} board={board} onBoard={setViewBoard} loaded={loaded} owner={owner} colors={colors} finished={finished}
                        resolved={resolved} sel={selIdx} />
                </div>
            </div>
        </PanelShell>
    );
}

function PanelShell({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
    return (
        <section className="flex h-[45%] min-h-[260px] shrink-0 flex-col border-t border-border bg-background" aria-label="Fabric cord projection">
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-4">
                <h2 className="text-sm font-semibold">Cord projection</h2>
                <span className="text-xs text-muted-foreground">Point on the fabric ↔ cord number ↔ creel eyelet and batch</span>
                <span className="flex-1" />
                <button type="button" onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Close projection">
                    <X className="size-4" />
                </button>
            </div>
            {children}
        </section>
    );
}

function Readout({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="grid gap-0.5">
            <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
            <span className="font-mono text-xs font-semibold tabular-nums">{children}</span>
        </div>
    );
}

// ── Point entry ───────────────────────────────────────────────────────────────

function PointForm({ cfg, spec, layout, onAdd }: { cfg: CreelType; spec: Spec | null; layout: Layout; onAdd: (p: CordPoint) => void }) {
    const [mode, setMode] = useState<'dist' | 'cord' | 'eyelet'>('dist');
    const [edge, setEdge] = useState<Edge>('RH');
    const [val, setVal]   = useState('');
    const [face, setFace] = useState<Face>('AO');
    const [col, setCol]   = useState('');
    const [row, setRow]   = useState<Row>('A');
    const [note, setNote] = useState('');
    const [err, setErr]   = useState('');

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!spec) return setErr('Enter a fabric width and total ends above zero first.');
        let p: CordPoint;
        if (mode === 'eyelet') {
            const c = Number(col);
            if (spec.n !== layout.n) return setErr(`Creel-position points need total ends set to ${layout.n}, the number of loaded bobbins.`);
            if (!Number.isInteger(c) || c < 1 || c > cfg.cols) return setErr(`Column must be a whole number from 1 to ${cfg.cols}.`);
            if (!layout.A.inv.has(keyOf(face, c, row)) && !layout.B.inv.has(keyOf(face, c, row))) return setErr(`${face} ${c}${row} is not loaded.`);
            p = { mode, face, column: c, row };
            setCol('');
        } else {
            const v = parseFloat(val);
            if (isNaN(v)) return setErr('Enter a value for the point.');
            if (mode === 'dist' && (v < 0 || v > spec.w)) return setErr(`Distance must be between 0 and ${f1(spec.w)} cm.`);
            if (mode === 'cord' && (v < 1 || v > spec.n || !Number.isInteger(v))) return setErr(`Cord no. must be a whole number from 1 to ${spec.n}.`);
            p = { mode, edge, input: v };
            setVal('');
        }
        if (note.trim()) p.note = note.trim();
        setNote('');
        setErr('');
        onAdd(p);
    };

    return (
        <form onSubmit={submit} noValidate className="flex flex-wrap items-center gap-3">
            <Segmented
                label="Input by"
                size="md"
                items={[{ value: 'dist', label: 'Distance' }, { value: 'cord', label: 'Cord no.' }, { value: 'eyelet', label: 'Creel position' }]}
                active={(m) => m === mode}
                onPick={(m) => { setMode(m); setErr(''); }}
            />
            {mode === 'eyelet' ? (
                <>
                    <Select value={face} onValueChange={(v) => setFace(v as Face)}>
                        <SelectTrigger className="h-7 w-auto font-mono text-xs" aria-label="Creel face"><SelectValue /></SelectTrigger>
                        <SelectContent>{FACES.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
                    </Select>
                    <Field label="Column">
                        <Input type="number" min={1} max={cfg.cols} className="h-7 w-16 font-mono text-xs" placeholder={`1–${cfg.cols}`} value={col} onChange={(e) => setCol(e.target.value)} />
                    </Field>
                    <Segmented label="Row" items={ROWS.map((r) => ({ value: r, label: r }))} active={(r) => r === row} onPick={setRow} size="md" />
                </>
            ) : (
                <>
                    <Segmented label="From edge" items={[{ value: 'LH', label: 'LH' }, { value: 'RH', label: 'RH' }]} active={(e) => e === edge} onPick={setEdge} size="md" />
                    <Field label={mode === 'dist' ? `cm from ${edge}` : `Cord from ${edge}`}>
                        <Input type="number" step={mode === 'dist' ? '0.1' : '1'} min="0" className="h-7 w-20 font-mono text-xs" placeholder={mode === 'dist' ? '35.5' : '128'}
                            value={val} onChange={(e) => setVal(e.target.value)} />
                    </Field>
                </>
            )}
            <Input className="h-7 w-44 text-xs" placeholder="Note, e.g. loose cord" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
            <Button type="submit" size="sm" className="h-7 text-xs">Add point</Button>
            {err && <span role="alert" className="text-xs text-destructive">{err}</span>}
        </form>
    );
}

// ── Fabric strip ──────────────────────────────────────────────────────────────

const FL = 60, FR = 940, FTOP = 70, FH = 80;

function FabricStrip({ spec: s, layout: lay, owner, colors, finished, resolved, sel, onSelect, onMove }: {
    spec: Spec; layout: Layout; owner: Map<string, string>; colors: Map<string, string>; finished: Map<string, number>;
    resolved: (Resolved | null)[]; sel: number; onSelect: (i: number) => void; onMove: (i: number, dLH: number, cLH: number) => void;
}) {
    const svgRef = useRef<SVGSVGElement>(null);
    const drag = useRef<{ i: number; id: number } | null>(null);
    const X = (d: number) => FL + (d / s.w) * (FR - FL);
    const mapped = s.n === lay.n;

    // Face bands (and rows, in row-by-row order), the batch strip and finished-early marks, from the loaded eyelets.
    const { bands, runs, fe } = useMemo(() => {
        const bands: { x0: number; x1: number; label: string; wallChange: boolean; last: boolean }[] = [];
        const runs: { x0: number; x1: number; batch: string }[] = [];
        const fe: number[] = [];
        if (!mapped) return { bands, runs, fe };
        const rows = lay.order === 'rows';
        for (const side of ['A', 'B'] as const) {
            const arr = side === 'A' ? lay.A.arr : lay.B.arr;
            const segs: { k: string; a: number; e: number; face: Face; row: Row }[] = [];
            arr.forEach((e, i) => {
                const k = rows ? e.face + e.row : e.face, last = segs[segs.length - 1];
                if (last && last.k === k) last.e = i + 1; else segs.push({ k, a: i + 1, e: i + 1, face: e.face, row: e.row });
            });
            const pos = (c: number) => (side === 'A' ? X(c / s.epc) : X(s.w - c / s.epc));
            segs.forEach((sg, i) => bands.push({
                x0: pos(sg.a - 1), x1: pos(sg.e),
                label: rows ? `${sg.face}·${sg.row}` : `${sg.face} face`,
                wallChange: !!segs[i + 1] && segs[i + 1].face !== sg.face,
                last: !segs[i + 1],
            }));
        }
        let run: { a: number; e: number; b: string | undefined } | null = null;
        const flush = () => { if (run?.b) runs.push({ x0: X((run.a - 1) / s.epc), x1: X(run.e / s.epc), batch: run.b }); };
        for (let c = 1; c <= s.n; c++) {
            const e = c <= lay.nA ? lay.A.arr[c - 1] : lay.B.arr[s.n - c];
            const b = owner.get(e.key);
            if (finished.has(e.key)) fe.push(c);
            if (run && run.b === b) run.e = c; else { flush(); run = { a: c, e: c, b }; }
        }
        flush();
        return { bands, runs, fe };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- X depends on s
    }, [s.w, s.n, lay, owner, finished, mapped]);

    const toX = (e: ReactPointerEvent) => {
        const svg = svgRef.current!, pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        return pt.matrixTransform(svg.getScreenCTM()!.inverse());
    };
    const moveTo = (i: number, x: number) => {
        const dLH = Math.min(Math.max(((x - FL) / (FR - FL)) * s.w, 0), s.w);
        onMove(i, dLH, Math.min(Math.max(Math.ceil(dLH * s.epc), 1), s.n));
    };
    const down = (e: ReactPointerEvent<SVGSVGElement>) => {
        const P = toX(e);
        if (P.y < FTOP - 12 || P.y > FTOP + FH + 12) return;
        let best = -1, bd = 14;
        resolved.forEach((r, i) => {
            if (!r) return;
            const dx = Math.abs(X(r.dLH) - P.x);
            if (dx < bd || (dx === bd && i === sel)) { bd = dx; best = i; }
        });
        if (best < 0) return;
        e.preventDefault();
        onSelect(best);
        drag.current = { i: best, id: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus({ preventScroll: true });
        moveTo(best, P.x);
    };
    const move = (e: ReactPointerEvent<SVGSVGElement>) => { if (drag.current?.id === e.pointerId) moveTo(drag.current.i, toX(e).x); };
    const up = (e: ReactPointerEvent<SVGSVGElement>) => { if (drag.current?.id === e.pointerId) drag.current = null; };
    const key = (e: ReactKeyboardEvent) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const r = resolved[sel];
        if (!r) return;
        e.preventDefault();
        const cLH = Math.min(Math.max(r.cLH + (e.shiftKey ? 10 : 1) * (e.key === 'ArrowLeft' ? -1 : 1), 1), s.n);
        onMove(sel, (cLH - 0.5) / s.epc, cLH);
    };

    const mid = X(lay.nA / s.epc), st = niceStep(s.w), ticks: number[] = [];
    for (let d = 0; d <= s.w + 1e-9; d += st) ticks.push(d);
    const every = Math.max(1, Math.ceil(s.n / 180)), cords: number[] = [];
    for (let i = every; i <= s.n; i += every) cords.push(X((i - 0.5) / s.epc));

    return (
        <div className="mt-3 overflow-x-auto">
            <svg
                ref={svgRef}
                viewBox="0 0 1000 220"
                className="block w-full min-w-[640px] touch-pan-y select-none font-mono [font-variant-numeric:tabular-nums] focus-visible:outline-2 focus-visible:outline-ring"
                role="application"
                tabIndex={0}
                aria-label="Fabric width projection. Drag a point marker, or use the left and right arrow keys to move the selected point one cord; hold Shift for ten cords."
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}
            >
                <rect x={FL} y={FTOP} width={FR - FL} height={FH} fill="#e7e1d2" stroke="#b9ae94" className="dark:fill-[#3a362c]" />
                {mapped && <>
                    <rect x={FL} y={FTOP} width={mid - FL} height={FH} fill={SIDE_A} opacity={0.13} />
                    <rect x={mid} y={FTOP} width={FR - mid} height={FH} fill={SIDE_B} opacity={0.1} />
                </>}
                {cords.map((x, i) => <line key={i} x1={x} x2={x} y1={FTOP + 18} y2={FTOP + FH} stroke="#b9ae94" opacity={0.7} />)}
                {bands.map((b, i) => (
                    <g key={i}>
                        {!b.last && <line x1={b.x1} x2={b.x1} y1={FTOP} y2={FTOP + FH} stroke="var(--muted-foreground)" strokeWidth={b.wallChange ? 1.5 : 1} strokeDasharray={b.wallChange ? '6 3' : '3 3'} />}
                        {Math.abs(b.x1 - b.x0) > b.label.length * 6.8 + 6 && (
                            <text x={(b.x0 + b.x1) / 2} y={FTOP + 13} fill="var(--foreground)" fontSize={11} textAnchor="middle">{b.label}</text>
                        )}
                    </g>
                ))}
                {mapped && <line x1={mid} x2={mid} y1={FTOP} y2={FTOP + FH} stroke="var(--muted-foreground)" strokeWidth={2} />}
                {runs.map((r, i) => (
                    <rect key={i} x={r.x0} y={FTOP + FH - 16} width={Math.max(r.x1 - r.x0, 0.6)} height={16} fill={colors.get(r.batch) ?? '#94a3b8'} opacity={0.95}>
                        <title>{r.batch}</title>
                    </rect>
                ))}
                {fe.map((c) => { const x = X((c - 0.5) / s.epc); return <path key={c} d={`M${x - 4} ${FTOP + FH - 25}h8l-4 7z`} fill={FE_COLOR} />; })}
                {runs.length > 0 && <text x={FR + 6} y={FTOP + FH - 4} fill="var(--muted-foreground)" fontSize={10}>batch</text>}

                {mapped && <>
                    <text x={Math.max((FL + mid) / 2, FL + 130)} y={FTOP - 46} fill={SIDE_A} fontSize={12} fontWeight={600} textAnchor="middle">Side A creel · {lay.nA}</text>
                    <text x={Math.min((mid + FR) / 2, FR - 130)} y={FTOP - 46} fill={SIDE_B} fontSize={12} fontWeight={600} textAnchor="middle">Side B creel · {lay.nB}</text>
                </>}
                <text x={FL} y={FTOP - 46} fill="var(--foreground)" fontSize={13} fontWeight={600}>LH</text>
                <text x={FR} y={FTOP - 46} fill="var(--foreground)" fontSize={13} fontWeight={600} textAnchor="end">RH</text>
                {ticks.map((d) => (
                    <g key={d}>
                        <line x1={X(d)} x2={X(d)} y1={FTOP - 6} y2={FTOP} stroke="var(--muted-foreground)" />
                        <text x={X(d)} y={FTOP - 10} fill="var(--muted-foreground)" fontSize={11} textAnchor="middle">{+d.toFixed(2)}</text>
                        <line x1={X(s.w - d)} x2={X(s.w - d)} y1={FTOP + FH} y2={FTOP + FH + 6} stroke="var(--muted-foreground)" />
                        <text x={X(s.w - d)} y={FTOP + FH + 19} fill="var(--muted-foreground)" fontSize={11} textAnchor="middle">{+d.toFixed(2)}</text>
                    </g>
                ))}
                <text x={FL} y={FTOP - 28} fill="var(--muted-foreground)" fontSize={11}>top scale: cm from LH</text>
                <text x={FR} y={FTOP + FH + 38} fill="var(--muted-foreground)" fontSize={11} textAnchor="end">bottom scale: cm from RH</text>
                <text x={FL} y={FTOP + FH + 38} fill="var(--muted-foreground)" fontSize={11}>width {f1(s.w)} cm · {s.n} ends</text>

                {resolved.map((r, i) => {
                    if (!r) return null;
                    const c = POINT_COLORS[i % POINT_COLORS.length], x = X(r.dLH), on = i === sel;
                    return (
                        <g key={i} className="cursor-grab">
                            <rect x={x - 8} y={FTOP - 2} width={16} height={FH + 4} fill="transparent" />
                            <line x1={x} x2={x} y1={FTOP - 2} y2={FTOP + FH + 2} stroke={c} strokeWidth={on ? 3.5 : 2.5} />
                            <circle cx={x} cy={FTOP + FH / 2} r={on ? 11 : 9} fill={c} stroke="var(--background)" strokeWidth={on ? 2 : 0} />
                            <text x={x} y={FTOP + FH / 2 + 4} fill="#fff" fontSize={11} fontWeight={600} textAnchor="middle" pointerEvents="none">{i + 1}</text>
                        </g>
                    );
                })}
            </svg>
            <p className="mt-1 text-[11px] text-muted-foreground">
                Drag a marker, or click the strip and use ← → to step one cord (Shift for 10). Coloured strip = yarn batch per cord; amber marks = finished early.
                {lay.order === 'straight' ? ' Outer face from its far end to the slot (dashed), then inner face from the slot to the centre.' : ' Outer face rows A–E, then inner face rows A–E, from each selvedge toward the centre.'}
            </p>
        </div>
    );
}

function BatchTag({ k, owner, colors, finished }: { k: string; owner: Map<string, string>; colors: Map<string, string>; finished: Map<string, number> }) {
    const b = owner.get(k), m = finished.get(k);
    return (
        <span className="inline-flex items-center gap-1.5">
            {b ? <><span className="size-2 rounded-full" style={{ backgroundColor: colors.get(b) }} />{b}</> : <span className="text-muted-foreground">unassigned</span>}
            {m !== undefined && <span className="font-semibold text-amber-700 dark:text-amber-400">· FE{m ? ` ${m} m` : ''}</span>}
        </span>
    );
}

function LiveReadout({ r, i, owner, colors, finished }: { r: Resolved | null | undefined; i: number; owner: Map<string, string>; colors: Map<string, string>; finished: Map<string, number> }) {
    const k = 'mr-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground';
    return (
        <div className="mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-md bg-muted px-3 py-2 font-mono text-xs tabular-nums" aria-live="polite">
            {r ? (
                <>
                    <span className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-white" style={{ backgroundColor: POINT_COLORS[i % POINT_COLORS.length] }}>{i + 1}</span>
                    <span><span className={k}>From LH</span>{f2(r.dLH)} cm · cord {r.cLH}</span>
                    <span><span className={k}>From RH</span>{f2(r.dRH)} cm · cord {r.cRH}</span>
                    {r.eyelet && <span><span className={k}>Creel</span>{label(r.eyelet)} · L{r.eyelet.line} hole {r.eyelet.hole}</span>}
                    {r.eyelet && <span><span className={k}>Batch</span><BatchTag k={r.eyelet.key} owner={owner} colors={colors} finished={finished} /></span>}
                </>
            ) : (
                <span className="font-sans text-muted-foreground">Add or select a point to see its position.</span>
            )}
        </div>
    );
}

function PointsTable({ points, resolved, sel, owner, colors, finished, spec, layout, onSelect, onDelete }: {
    points: CordPoint[]; resolved: (Resolved | null)[]; sel: number;
    owner: Map<string, string>; colors: Map<string, string>; finished: Map<string, number>;
    spec: Spec | null; layout: Layout;
    onSelect: (i: number) => void; onDelete: (i: number) => void;
}) {
    const th = 'px-2 py-1.5 text-left text-[10px] font-medium uppercase tracking-wide text-muted-foreground whitespace-nowrap';
    const td = 'px-2 py-1.5 font-mono tabular-nums whitespace-nowrap';
    return (
        <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-xs">
                <thead className="border-b border-border">
                    <tr>
                        <th className={th}>#</th><th className={th}>Entered</th>
                        <th className={`${th} text-right`}>LH cm</th><th className={`${th} text-right`}>Cord LH</th>
                        <th className={`${th} text-right`}>RH cm</th><th className={`${th} text-right`}>Cord RH</th>
                        <th className={th}>Creel</th><th className={th}>Batch</th><th className={th}>Note</th><th />
                    </tr>
                </thead>
                <tbody>
                    {points.length === 0 && (
                        <tr><td colSpan={10} className="px-2 py-5 text-center text-muted-foreground">No points yet. Enter a distance, cord number or creel position, then Add point.</td></tr>
                    )}
                    {points.map((p, i) => {
                        const r = resolved[i];
                        const entered = p.mode === 'eyelet' ? label(p) : p.mode === 'dist' ? `${p.edge} ${+p.input.toFixed(2)} cm` : `${p.edge} cord ${p.input}`;
                        return (
                            <tr
                                key={i}
                                tabIndex={0}
                                onClick={() => onSelect(i)}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(i); } }}
                                className={`cursor-pointer border-b border-border last:border-0 hover:bg-muted/60 ${i === sel ? 'bg-muted shadow-[inset_3px_0_0] shadow-orange-600' : ''}`}
                            >
                                <td className={td}><span className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-white" style={{ backgroundColor: POINT_COLORS[i % POINT_COLORS.length] }}>{i + 1}</span></td>
                                <td className={td}>{entered}</td>
                                {r ? (
                                    <>
                                        <td className={`${td} text-right`}>{f1(r.dLH)}</td><td className={`${td} text-right`}>{r.cLH}</td>
                                        <td className={`${td} text-right`}>{f1(r.dRH)}</td><td className={`${td} text-right`}>{r.cRH}</td>
                                        <td className={td}>{r.eyelet ? <>{label(r.eyelet)} <span className="text-muted-foreground">L{r.eyelet.line}·{r.eyelet.hole}</span></> : '–'}</td>
                                        <td className={td}>{r.eyelet ? <BatchTag k={r.eyelet.key} owner={owner} colors={colors} finished={finished} /> : '–'}</td>
                                    </>
                                ) : (
                                    <td colSpan={6} className="px-2 py-1.5 text-muted-foreground">
                                        {!spec ? 'Needs width and ends' : p.mode === 'eyelet' && spec.n === layout.n ? 'This position is not loaded' : `Needs total ends = ${layout.n} loaded bobbins`}
                                    </td>
                                )}
                                <td className="px-2 py-1.5">{p.note}</td>
                                <td className="px-1">
                                    <button type="button" onClick={(e) => { e.stopPropagation(); onDelete(i); }} className="rounded p-1 text-muted-foreground hover:text-destructive" aria-label={`Delete point ${i + 1}`}>
                                        <X className="size-3.5" />
                                    </button>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

// ── Eyelet board ──────────────────────────────────────────────────────────────

function EyeletBoard({ cfg, board, onBoard, loaded, owner, colors, finished, resolved, sel }: {
    cfg: CreelType; board: { side: 'A' | 'B'; row: Row } | null; onBoard: (b: { side: 'A' | 'B'; row: Row }) => void;
    loaded: Set<string>; owner: Map<string, string>; colors: Map<string, string>; finished: Map<string, number>;
    resolved: (Resolved | null)[]; sel: number;
}) {
    const b = board ?? { side: 'A' as const, row: 'A' as Row };
    const pts = new Map<string, number>();
    resolved.forEach((r, i) => { if (r?.eyelet) pts.set(r.eyelet.key, i); });
    const selKey = resolved[sel]?.eyelet?.key;

    const NL = cfg.lines.length, maxH = Math.max(...cfg.lines), p = Math.min(26, 440 / (maxH - 0.5)), R = 7, top = 58, lh = 46, slot = 500;
    const faces: Face[] = b.side === 'A' ? ['AO', 'AI'] : ['BO', 'BI'];

    return (
        <div className="min-w-0 rounded-md border border-border p-2">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold">Eyelet board</span>
                <Segmented label="Board side" items={[{ value: 'A', label: 'Side A' }, { value: 'B', label: 'Side B' }]} active={(s) => s === b.side} onPick={(s) => onBoard({ ...b, side: s })} />
                <Segmented label="Board row" items={ROWS.map((r) => ({ value: r, label: r }))} active={(r) => r === b.row} onPick={(r) => onBoard({ ...b, row: r })} />
                <span className="text-muted-foreground">viewed from the loom side</span>
            </div>
            <div className="overflow-x-auto">
                <svg viewBox={`0 0 1000 ${top + NL * lh + 10}`} className="block w-full min-w-[560px] font-mono" role="img" aria-label={`Side ${b.side} row ${b.row} eyelet board`}>
                    <rect x={20} y={top - 28} width={960} height={NL * lh + 16} rx={6} fill="var(--muted)" stroke="var(--border)" />
                    <line x1={slot} x2={slot} y1={top - 24} y2={top + NL * lh - 16} stroke="var(--muted-foreground)" strokeWidth={2} />
                    <text x={slot} y={top - 36} fill="var(--muted-foreground)" fontSize={11} textAnchor="middle">slot · col 1</text>
                    {faces.map((face) => {
                        const dir = dirOf(face);
                        let c = 0;
                        return (
                            <g key={face}>
                                <text x={slot + dir * 240} y={top - 36} fill="var(--foreground)" fontSize={12} fontWeight={600} textAnchor="middle">{face} · {face[1] === 'O' ? 'outer' : 'inner'} face</text>
                                {cfg.lines.map((n, li) => {
                                    const y = top + (NL - 1 - li) * lh, stOff = n === maxH ? 0 : 0.5;
                                    const x0 = slot + dir * 10, x1 = slot + dir * 470;
                                    return (
                                        <g key={li}>
                                            <rect x={Math.min(x0, x1)} y={y + R + 3} width={460} height={14} rx={2} fill="var(--background)" stroke="var(--border)" />
                                            {Array.from({ length: n }, (_, k) => {
                                                c++;
                                                const col = c, x = slot + dir * (16 + (stOff + k) * p), key = keyOf(face, col, b.row);
                                                const isLoaded = loaded.has(key), batch = owner.get(key), pi = pts.get(key), isSel = key === selKey, fe = finished.get(key);
                                                const e = eyeletOf(cfg, col)!;
                                                return (
                                                    <g key={col}>
                                                        <title>{`${face} ${col}${b.row} · L${e.line} hole ${e.hole}${isLoaded ? '' : ' · unloaded'}${batch ? ` · batch ${batch}` : ''}${fe !== undefined ? ` · finished early${fe ? ` ${fe} m` : ''}` : ''}`}</title>
                                                        {isSel ? <circle cx={x} cy={y} r={R + 5} fill="none" stroke="#06b6d4" strokeWidth={2.5} />
                                                            : pi !== undefined && <circle cx={x} cy={y} r={R + 4} fill="none" stroke={POINT_COLORS[pi % POINT_COLORS.length]} strokeWidth={2} />}
                                                        {fe !== undefined && <circle cx={x} cy={y} r={R + 1.8} fill="none" stroke={FE_COLOR} strokeWidth={2} />}
                                                        {isLoaded
                                                            ? <><circle cx={x} cy={y} r={R} fill={batch ? colors.get(batch) : '#c58bc0'} /><circle cx={x} cy={y} r={2.6} fill="var(--background)" /></>
                                                            : <circle cx={x} cy={y} r={R} fill="var(--background)" stroke="var(--muted-foreground)" strokeWidth={1.2} strokeDasharray="2 2" />}
                                                        <text x={x} y={y + R + 13} fill={isSel ? '#0891b2' : 'var(--foreground)'} fontSize={10} fontWeight={isSel ? 600 : 400} textAnchor="middle">{col}</text>
                                                    </g>
                                                );
                                            })}
                                        </g>
                                    );
                                })}
                            </g>
                        );
                    })}
                </svg>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">Lines L1 (bottom) to L{NL} (top). Hollow = unloaded · amber ring = finished early · cyan = selected point.</p>
        </div>
    );
}
