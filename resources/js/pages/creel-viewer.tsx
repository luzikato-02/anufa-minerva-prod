import { type BatchPosition, type RowName, type SideName, COLS, Creel3DViewer, PALETTE_HEX } from '@/components/creel-3d-viewer';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { Head } from '@inertiajs/react';
import axios from 'axios';
import {
    Activity, AlertCircle, ArrowLeft, Check, CheckCircle2, ChevronDown, ChevronRight, CircleOff, FileSpreadsheet, Flag, Hash,
    Loader2, MousePointerClick, MoveHorizontal, Plus, Rotate3d, Ruler, Save, Search, SlidersHorizontal, SquareDashedMousePointer, Table2, TriangleAlert, X,
} from 'lucide-react';
import { Field, Segmented } from '@/components/creel-controls';
import { CordProjectionPanel } from '@/components/cord-projection-panel';
import { CREEL_TYPES, type Layout, cordsOf, creelTypeFor, fabricWidthCm } from '@/lib/cord-projection';
import { applyFieldSheet, type BatchGroup, BLANK_GROUP, countBobbins, groupBatches } from '@/lib/creel-batch-fields';
import { loadFromLocalStorage, saveToLocalStorage } from '@/lib/localStorage';
import { type ReactNode, type RefObject, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

// ── types ─────────────────────────────────────────────────────────────────────

interface RawBatch {
    batch: string;
    net_weight: number;
    count: number;
    creel_side: string;
    creel_from: string;
    creel_to: string;
    material: string | null;
    shift_load?: string;
    user_name?: string | null;
    custom?: Record<string, string>;
}

interface AssignedBatch {
    batch: string;
    positions: BatchPosition[];
}

interface BatchItem {
    batch: string;
    net_weight: number;
    creel_side: string;
    creel_from: string;
    creel_to: string;
    count: number;
    material: string | null;
    custom: Record<string, string>;
    positions: BatchPosition[];
}

interface FinishedPosition {
    side: string;
    column: number;
    row: string;
    meters: number;
}

interface Props {
    record: {
        id: number;
        order_number: string;
        machine: string | null;
        date_string: string | null;
        operator: string | null;
        metadata: {
            batch_count: number;
            total_weight: number;
            file_name: string;
            upload_date: string;
            df_width?: number | null;
            gf_width?: number | null;
            standard_total_ends?: number | null;
            creel_type?: number | null;
        } | null;
        raw_batches: RawBatch[] | null;
        batches: Array<AssignedBatch & Record<string, unknown>>;
    };
    finishedPositions: FinishedPosition[];
}

// ── RawDataDialog ─────────────────────────────────────────────────────────────

function RawDataDialog({
    recordId,
    initialRaw,
    onSaved,
    onClose,
}: {
    recordId: number;
    initialRaw: RawBatch[];
    onSaved: (raw: RawBatch[]) => void;
    onClose: () => void;
}) {
    const [rows, setRows]   = useState<RawBatch[]>(() => initialRaw.map((r) => ({ ...r })));
    const [saving, setSaving] = useState(false);
    const [error, setError]   = useState<string | null>(null);
    const [fields, setFields] = useState<string[]>(() => [...new Set(initialRaw.flatMap((r) => Object.keys(r.custom ?? {})))]);
    const [newField, setNewField] = useState('');
    const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    // Fill field columns from an uploaded sheet; nothing is stored until Save Changes.
    const importSheet = async (file: File) => {
        try {
            const XLSX = await import('xlsx');
            const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
            const res = applyFieldSheet(rows, fields, aoa);
            if (!res.ok) { setImportMsg({ ok: false, text: res.error }); return; }
            setRows(res.rows);
            setFields(res.fields);
            const missing = res.unmatched.length
                ? ` Not in this record: ${res.unmatched.slice(0, 10).join(', ')}${res.unmatched.length > 10 ? ` and ${res.unmatched.length - 10} more` : ''}.`
                : '';
            setImportMsg({ ok: true, text: `Filled ${res.updated} batch${res.updated === 1 ? '' : 'es'} from ${file.name}. Review, then Save Changes.${missing}` });
        } catch {
            setImportMsg({ ok: false, text: `Could not read ${file.name}. Upload an .xlsx, .xls or .csv file.` });
        }
    };

    const update = (i: number, field: keyof RawBatch, val: string | number) =>
        setRows((prev) => prev.map((r, j) => (j === i ? { ...r, [field]: val } : r)));

    const updateCustom = (i: number, field: string, val: string) =>
        setRows((prev) => prev.map((r, j) => (j === i ? { ...r, custom: { ...r.custom, [field]: val } } : r)));

    const addField = () => {
        const name = newField.trim();
        if (name && !fields.includes(name)) setFields((prev) => [...prev, name]);
        setNewField('');
    };

    const removeField = (name: string) => {
        setFields((prev) => prev.filter((f) => f !== name));
        setRows((prev) => prev.map((r) => ({
            ...r,
            custom: Object.fromEntries(Object.entries(r.custom ?? {}).filter(([k]) => k !== name)),
        })));
    };

    const handleSave = async () => {
        setSaving(true);
        setError(null);
        try {
            const csrf = await axios.get('/csrf-token');
            const res  = await axios.patch(
                `/creel-records/${recordId}/raw`,
                // Every row carries every field so a just-added, still-empty column survives the save.
                { raw_batches: rows.map((r) => ({ ...r, custom: Object.fromEntries(fields.map((f) => [f, r.custom?.[f] ?? ''])) })) },
                { headers: { 'X-CSRF-TOKEN': csrf.data.csrfToken } },
            );
            onSaved(res.data.raw_batches);
        } catch (err: unknown) {
            setError(
                axios.isAxiosError(err) && err.response?.data?.message
                    ? err.response.data.message
                    : 'Save failed. Please try again.',
            );
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
            <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-[1100px]">
                <DialogHeader>
                    <DialogTitle>Raw XLSX Data</DialogTitle>
                    <DialogDescription>
                        Edit ERP import metadata. Assigned bobbin positions are not affected.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex items-center gap-2">
                    <Input
                        value={newField}
                        onChange={(e) => setNewField(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') addField(); }}
                        placeholder="New field name, e.g. Machine No."
                        maxLength={50}
                        className="h-8 w-64 text-xs"
                    />
                    <Button size="sm" variant="outline" onClick={addField} disabled={!newField.trim() || fields.length >= 20}>
                        <Plus className="mr-1 h-3.5 w-3.5" />Add field
                    </Button>
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => fileRef.current?.click()}
                        title='First row: "Batch No", then one column per field'
                        className="ml-auto"
                    >
                        <FileSpreadsheet className="mr-1 h-3.5 w-3.5" />Import fields from Excel
                    </Button>
                    <input
                        ref={fileRef}
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        className="hidden"
                        onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void importSheet(f);
                        }}
                    />
                </div>
                <p className="text-[11px] text-muted-foreground">
                    Excel import: first row <span className="font-mono">Batch No</span>, then one column per field. Matching batches are filled in; empty cells keep the current value.
                </p>
                {importMsg && (
                    <p className={`rounded-md px-3 py-2 text-xs ${importMsg.ok ? 'bg-muted text-foreground' : 'bg-destructive/10 text-destructive'}`}>
                        {importMsg.text}
                    </p>
                )}

                <div className="min-h-0 flex-1 overflow-auto">
                    <Table>
                        <TableHeader className="sticky top-0 z-10 bg-background">
                            <TableRow>
                                <TableHead className="w-[140px]">Batch</TableHead>
                                <TableHead className="w-[130px]">Material</TableHead>
                                <TableHead className="w-[80px] text-right">Wt (kg)</TableHead>
                                <TableHead className="w-[110px]">Side</TableHead>
                                <TableHead className="w-[90px]">From</TableHead>
                                <TableHead className="w-[90px]">To</TableHead>
                                <TableHead className="w-[80px] text-right">Quota</TableHead>
                                {fields.map((f) => (
                                    <TableHead key={f} className="min-w-[130px]">
                                        <span className="inline-flex items-center gap-1">
                                            {f}
                                            <button
                                                type="button"
                                                onClick={() => removeField(f)}
                                                className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                                                aria-label={`Remove field ${f}`}
                                                title={`Remove field ${f}`}
                                            >
                                                <X className="h-3 w-3" />
                                            </button>
                                        </span>
                                    </TableHead>
                                ))}
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {rows.map((r, i) => (
                                <TableRow key={i}>
                                    <TableCell className="font-mono text-xs">{r.batch}</TableCell>
                                    <TableCell className="font-mono text-xs text-muted-foreground">{r.material ?? '—'}</TableCell>
                                    <TableCell className="text-right text-xs">{r.net_weight.toFixed(1)}</TableCell>
                                    <TableCell>
                                        <Input
                                            value={r.creel_side}
                                            onChange={(e) => update(i, 'creel_side', e.target.value.toUpperCase())}
                                            className="h-7 px-2 font-mono text-xs uppercase"
                                        />
                                    </TableCell>
                                    <TableCell>
                                        <Input
                                            value={r.creel_from}
                                            onChange={(e) => update(i, 'creel_from', e.target.value.toUpperCase())}
                                            className="h-7 px-2 font-mono text-xs uppercase"
                                        />
                                    </TableCell>
                                    <TableCell>
                                        <Input
                                            value={r.creel_to}
                                            onChange={(e) => update(i, 'creel_to', e.target.value.toUpperCase())}
                                            className="h-7 px-2 font-mono text-xs uppercase"
                                        />
                                    </TableCell>
                                    <TableCell>
                                        <Input
                                            type="number"
                                            value={r.count}
                                            onChange={(e) => update(i, 'count', parseInt(e.target.value) || 0)}
                                            className="h-7 px-2 text-right text-xs"
                                        />
                                    </TableCell>
                                    {fields.map((f) => (
                                        <TableCell key={f}>
                                            <Input
                                                value={r.custom?.[f] ?? ''}
                                                onChange={(e) => updateCustom(i, f, e.target.value)}
                                                maxLength={255}
                                                aria-label={`${f} for ${r.batch}`}
                                                className="h-7 px-2 text-xs"
                                            />
                                        </TableCell>
                                    ))}
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>

                {error && (
                    <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        {error}
                    </div>
                )}

                <div className="flex justify-end gap-2 border-t pt-4">
                    <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
                    <Button onClick={handleSave} disabled={saving}>
                        {saving
                            ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Saving…</>
                            : <><CheckCircle2 className="mr-2 h-4 w-4" />Save Changes</>}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

// ── Position helpers ──────────────────────────────────────────────────────────

const ROWS_ORDER: RowName[] = ['A', 'B', 'C', 'D', 'E'];
const ALL_SIDES: SideName[] = ['AI', 'AO', 'BI', 'BO'];

function posKey(p: BatchPosition) {
    return `${p.side}:${p.column}:${p.row}`;
}

// Columns on the record's creel type, for the selection forms.
const ColsContext = createContext(COLS);

function parsePos(s: string, cols: number): { col: number; row: RowName } | null {
    const m = s.trim().toUpperCase().match(/^(\d+)([A-E])$/);
    if (!m) return null;
    const col = parseInt(m[1]);
    if (col < 1 || col > cols) return null;
    return { col, row: m[2] as RowName };
}

function buildRange(sides: SideName[], start: { col: number; row: RowName }, end: { col: number; row: RowName }): BatchPosition[] {
    const positions: BatchPosition[] = [];
    for (const side of sides) {
        for (let col = start.col; col <= end.col; col++) {
            const rowStart = col === start.col ? ROWS_ORDER.indexOf(start.row) : 0;
            const rowEnd   = col === end.col   ? ROWS_ORDER.indexOf(end.row)   : ROWS_ORDER.length - 1;
            for (let ri = rowStart; ri <= rowEnd; ri++) {
                positions.push({ side, column: col, row: ROWS_ORDER[ri] });
            }
        }
    }
    return positions;
}

// buildZigzag: one bobbin per column, row bounces A↔E following the initial direction.
function buildZigzag(
    sides: SideName[],
    start: { col: number; row: RowName },
    toCol: number,
    direction: 'up' | 'down',
): BatchPosition[] {
    if (toCol < start.col) return [];
    const positions: BatchPosition[] = [];
    let rowIdx = ROWS_ORDER.indexOf(start.row);
    let dir    = direction === 'up' ? 1 : -1;

    for (let col = start.col; col <= toCol; col++) {
        for (const side of sides) {
            positions.push({ side, column: col, row: ROWS_ORDER[rowIdx] });
        }
        const next = rowIdx + dir;
        if (next >= ROWS_ORDER.length) {
            rowIdx = ROWS_ORDER.length - 2;   // bounce down from E
            dir    = -1;
        } else if (next < 0) {
            rowIdx = 1;                        // bounce up from A
            dir    = 1;
        } else {
            rowIdx = next;
        }
    }
    return positions;
}

// Start position + count: 1A + 9 → 1A,1B,1C,1D,1E,2A,2B,2C,2D
function buildFromCount(
    sides: SideName[],
    start: { col: number; row: RowName },
    countPerSide: number,
    cols: number,
): BatchPosition[] {
    const positions: BatchPosition[] = [];
    let col    = start.col;
    let rowIdx = ROWS_ORDER.indexOf(start.row);
    for (let n = 0; n < countPerSide && col <= cols; n++) {
        for (const side of sides) {
            positions.push({ side, column: col, row: ROWS_ORDER[rowIdx] });
        }
        rowIdx++;
        if (rowIdx >= ROWS_ORDER.length) { rowIdx = 0; col++; }
    }
    return positions;
}

function computeEndPos(
    start: { col: number; row: RowName },
    countPerSide: number,
    cols: number,
): { col: number; row: RowName } | null {
    if (countPerSide <= 0) return null;
    const linearEnd = (start.col - 1) * 5 + ROWS_ORDER.indexOf(start.row) + countPerSide - 1;
    const endCol = Math.floor(linearEnd / 5) + 1;
    if (endCol > cols) return null;
    return { col: endCol, row: ROWS_ORDER[linearEnd % 5] };
}

// ── Small shared controls ─────────────────────────────────────────────────────

function SideChips({ sides, onChange }: { sides: SideName[]; onChange: (s: SideName[]) => void }) {
    const toggle = (s: SideName) =>
        onChange(sides.includes(s) ? (sides.length > 1 ? sides.filter((x) => x !== s) : sides) : [...sides, s]);
    return (
        <div className="flex items-center gap-1" role="group" aria-label="Sides to select on">
            <span className="mr-0.5 text-xs text-muted-foreground">Side</span>
            {ALL_SIDES.map((s) => (
                <button
                    key={s}
                    type="button"
                    aria-pressed={sides.includes(s)}
                    onClick={() => toggle(s)}
                    className={`h-7 rounded-md px-2 font-mono text-xs font-medium transition-colors ${
                        sides.includes(s) ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                >
                    {s}
                </button>
            ))}
        </div>
    );
}

const posInputClass = (bad: boolean) => `h-7 w-16 px-2 text-center font-mono text-xs ${bad ? 'border-destructive' : ''}`;

function AddButton({ n, disabled, onClick }: { n: number; disabled: boolean; onClick: () => void }) {
    return (
        <Button size="sm" variant="outline" className="h-7 text-xs" disabled={disabled} onClick={onClick}>
            Add {n > 0 ? n : ''} to selection
        </Button>
    );
}

// ── Selection methods (shown in the selection toolbar) ────────────────────────

function RangeSelectForm({ onSelect }: { onSelect: (positions: BatchPosition[]) => void }) {
    const [sides, setSides] = useState<SideName[]>(['AI']);
    const [from, setFrom]   = useState('');
    const [to, setTo]       = useState('');
    const cols = useContext(ColsContext);

    const fromParsed = parsePos(from, cols);
    const toParsed   = parsePos(to, cols);
    const ri = (r: RowName) => ROWS_ORDER.indexOf(r);

    // Normalise so start ≤ end in column-then-row order
    const range = fromParsed && toParsed
        ? (fromParsed.col < toParsed.col || (fromParsed.col === toParsed.col && ri(fromParsed.row) <= ri(toParsed.row))
            ? { start: fromParsed, end: toParsed }
            : { start: toParsed, end: fromParsed })
        : null;

    const count = range
        ? sides.length * (range.start.col === range.end.col
            ? ri(range.end.row) - ri(range.start.row) + 1
            : (ROWS_ORDER.length - ri(range.start.row)) + (range.end.col - range.start.col - 1) * ROWS_ORDER.length + (ri(range.end.row) + 1))
        : 0;

    return (
        <>
            <SideChips sides={sides} onChange={setSides} />
            <Field label="From">
                <Input value={from} onChange={(e) => setFrom(e.target.value.toUpperCase())} className={posInputClass(!!from && !fromParsed)} placeholder="1A" maxLength={4} />
            </Field>
            <Field label="To">
                <Input value={to} onChange={(e) => setTo(e.target.value.toUpperCase())} className={posInputClass(!!to && !toParsed)} placeholder="12E" maxLength={4} />
            </Field>
            <AddButton n={count} disabled={!range} onClick={() => range && onSelect(buildRange(sides, range.start, range.end))} />
        </>
    );
}

function CountSelectForm({ onSelect }: { onSelect: (positions: BatchPosition[]) => void }) {
    const [sides, setSides] = useState<SideName[]>(['AI']);
    const [from, setFrom]   = useState('');
    const [count, setCount] = useState('');
    const cols = useContext(ColsContext);

    const fromParsed = parsePos(from, cols);
    const countNum   = count.trim() !== '' ? parseInt(count.trim()) : null;
    const countValid = countNum !== null && !isNaN(countNum) && countNum > 0 && countNum <= 500;
    const valid      = fromParsed !== null && countValid;
    const end        = valid ? computeEndPos(fromParsed!, countNum!, cols) : null;

    const handleAdd = () => {
        if (!valid || !end) return;
        onSelect(buildFromCount(sides, fromParsed!, countNum!, cols));
        setFrom('');
        setCount('');
    };

    return (
        <>
            <SideChips sides={sides} onChange={setSides} />
            <Field label="Start">
                <Input value={from} onChange={(e) => setFrom(e.target.value.toUpperCase())} className={posInputClass(!!from && !fromParsed)} placeholder="1A" maxLength={4} />
            </Field>
            <Field label="Count">
                <Input value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} className={posInputClass(!!count && !countValid)} placeholder="10" maxLength={3} />
            </Field>
            {valid && (
                <span className={`font-mono text-[11px] ${end ? 'text-muted-foreground' : 'text-destructive'}`}>
                    {end ? `${fromParsed!.col}${fromParsed!.row} → ${end.col}${end.row}` : `Past column ${cols}`}
                </span>
            )}
            <AddButton n={valid && end ? countNum! * sides.length : 0} disabled={!valid || !end} onClick={handleAdd} />
        </>
    );
}

function ZigzagSelectForm({ onSelect }: { onSelect: (positions: BatchPosition[]) => void }) {
    const [sides, setSides]         = useState<SideName[]>(['AI']);
    const [from, setFrom]           = useState('');
    const [toCol, setToCol]         = useState('');
    const [direction, setDirection] = useState<'up' | 'down'>('up');
    const cols = useContext(ColsContext);

    const fromParsed = parsePos(from, cols);
    const toColNum   = toCol.trim() !== '' ? parseInt(toCol.trim()) : null;
    const toColValid = toColNum !== null && !isNaN(toColNum) && toColNum >= 1 && toColNum <= cols;
    const valid      = fromParsed !== null && toColValid && toColNum! >= fromParsed.col;
    const count      = valid ? buildZigzag(sides, fromParsed!, toColNum!, direction).length : 0;

    const handleAdd = () => {
        if (!valid) return;
        onSelect(buildZigzag(sides, fromParsed!, toColNum!, direction));
        setFrom('');
        setToCol('');
    };

    return (
        <>
            <SideChips sides={sides} onChange={setSides} />
            <Field label="Start">
                <Input value={from} onChange={(e) => setFrom(e.target.value.toUpperCase())} className={posInputClass(!!from && !fromParsed)} placeholder="14A" maxLength={4} />
            </Field>
            <Field label="To col">
                <Input value={toCol} onChange={(e) => setToCol(e.target.value.replace(/\D/g, ''))} className={posInputClass(!!toCol && !toColValid)} placeholder="30" maxLength={3} />
            </Field>
            <Segmented
                label="Initial direction"
                items={[{ value: 'up', label: '↑ to E', title: 'Start moving toward row E' }, { value: 'down', label: '↓ to A', title: 'Start moving toward row A' }]}
                active={(d) => d === direction}
                onPick={setDirection}
                size="md"
            />
            <AddButton n={count} disabled={!valid} onClick={handleAdd} />
        </>
    );
}

type SelectMethod = 'click' | 'count' | 'range' | 'zigzag';

function SelectionToolbar({ selectedCount, onAdd, onClear, onUnload, onAssign }: {
    selectedCount: number;
    onAdd: (positions: BatchPosition[]) => void;
    onClear: () => void;
    onUnload: () => void;
    onAssign: () => void;
}) {
    const [method, setMethod] = useState<SelectMethod>('click');
    return (
        <div className="absolute bottom-12 left-1/2 z-10 max-w-[calc(100%-1.5rem)] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-background shadow-xl">
            <div className="flex flex-wrap items-center gap-3 p-2">
                <Segmented
                    label="Selection method"
                    size="md"
                    items={[
                        { value: 'click',  label: <><MousePointerClick className="size-3.5" />Click</> },
                        { value: 'count',  label: <><Hash className="size-3.5" />Count</> },
                        { value: 'range',  label: <><MoveHorizontal className="size-3.5" />Range</> },
                        { value: 'zigzag', label: <><Activity className="size-3.5" />Zigzag</> },
                    ]}
                    active={(m) => m === method}
                    onPick={setMethod}
                />
                {method === 'click'  && <p className="pr-2 text-xs text-muted-foreground">Click bobbins in the view to add or remove them.</p>}
                {method === 'count'  && <CountSelectForm onSelect={onAdd} />}
                {method === 'range'  && <RangeSelectForm onSelect={onAdd} />}
                {method === 'zigzag' && <ZigzagSelectForm onSelect={onAdd} />}
            </div>
            {selectedCount > 0 && (
                <div className="flex items-center gap-2.5 border-t border-border bg-muted/50 py-2 pl-3.5 pr-2">
                    <span className="size-2 rounded-full bg-yellow-400" />
                    <span className="text-xs font-semibold">{selectedCount} bobbin{selectedCount !== 1 ? 's' : ''} selected</span>
                    <span className="flex-1" />
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onClear}><X className="size-3.5" />Clear</Button>
                    <Button size="sm" variant="outline" className="h-7 border-destructive/30 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onUnload}>
                        <CircleOff className="size-3.5" />Unload
                    </Button>
                    <Button size="sm" className="h-7 text-xs" onClick={onAssign}>Assign to batch…</Button>
                </div>
            )}
        </div>
    );
}

// ── Specs dialog ──────────────────────────────────────────────────────────────

interface Specs {
    df_width: number | null;
    gf_width: number | null;
    standard_total_ends: number | null;
    creel_type: number | null;
}

// Stays mounted while closed so the saved values survive reopening.
function SpecsDialog({ open, onOpenChange, recordId, initial, onSaved }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    recordId: number;
    initial: Specs;
    onSaved: (specs: Specs) => void;
}) {
    const [dfWidth, setDfWidth]     = useState(initial.df_width?.toString() ?? '');
    const [gfWidth, setGfWidth]     = useState(initial.gf_width?.toString() ?? '');
    const [totalEnds, setTotalEnds] = useState(initial.standard_total_ends?.toString() ?? '');
    const [creelType, setCreelType] = useState(initial.creel_type?.toString() ?? 'none');
    const [saving, setSaving]       = useState(false);
    const [error, setError]         = useState<string | null>(null);

    const handleSave = async () => {
        setSaving(true);
        setError(null);
        try {
            const csrf = await axios.get('/csrf-token');
            const specs: Specs = {
                df_width:             dfWidth !== ''   ? parseFloat(dfWidth)   : null,
                gf_width:             gfWidth !== ''   ? parseFloat(gfWidth)   : null,
                standard_total_ends:  totalEnds !== '' ? parseInt(totalEnds)   : null,
                creel_type:           creelType !== 'none' ? parseInt(creelType) : null,
            };
            await axios.patch(`/creel-records/${recordId}/specs`, specs, { headers: { 'X-CSRF-TOKEN': csrf.data.csrfToken } });
            onSaved(specs);
            onOpenChange(false);
        } catch (err) {
            setError(
                axios.isAxiosError(err) && err.response?.data?.message
                    ? err.response.data.message
                    : 'Save failed.',
            );
        } finally {
            setSaving(false);
        }
    };

    const guessed = creelTypeFor(null, totalEnds !== '' ? parseInt(totalEnds) : null);

    const specField = (label: string, value: string, set: (v: string) => void, placeholder: string) => (
        <label className="grid gap-1.5 text-sm font-medium">
            {label}
            <Input type="number" value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} />
        </label>
    );

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                    <DialogTitle>Weaving specs</DialogTitle>
                    <DialogDescription>Fabric widths and the standard number of ends for this order.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-3">
                    {specField('DF width (mm)', dfWidth, setDfWidth, 'e.g. 1450')}
                    {specField('GF width (mm)', gfWidth, setGfWidth, 'e.g. 1420')}
                    {specField('Standard total ends', totalEnds, setTotalEnds, 'e.g. 500')}
                    <div className="grid gap-1.5 text-sm font-medium">
                        Creel type
                        <Select value={creelType} onValueChange={setCreelType}>
                            <SelectTrigger aria-label="Creel type"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="none">Not set{guessed ? ` (guessed ${guessed.ends} from total ends)` : ''}</SelectItem>
                                {Object.values(CREEL_TYPES).map((t) => (
                                    <SelectItem key={t.ends} value={String(t.ends)}>{t.ends} ends · {t.cols} columns · {t.name}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <span className="text-xs font-normal text-muted-foreground">Sets how many columns the 3D creel shows and the eyelet boards used by the cord projection.</span>
                    </div>
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
                    <Button onClick={handleSave} disabled={saving}>
                        {saving ? <Loader2 className="animate-spin" /> : <Save />}
                        Save specs
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

// ── Batch panel (batch list + legend) ─────────────────────────────────────────

interface BatchStat {
    batch: string;
    material: string | null;
    net_weight: number;
    count: number;       // quota
    assigned: number;    // positions currently assigned (incl. unsaved)
    inSelection: number; // of those, how many are in the current selection
    finished: number;
    loaded: number;
    colorHex: string;
}

type StatusFilter = 'all' | 'short' | 'over' | 'early';

const STATUS_FILTERS: { value: StatusFilter; label: string; test: (s: BatchStat) => boolean }[] = [
    { value: 'all',   label: 'All',        test: () => true },
    { value: 'short', label: 'Short',      test: (s) => s.assigned < s.count },
    { value: 'over',  label: 'Over',       test: (s) => s.assigned > s.count },
    { value: 'early', label: 'Fin. early', test: (s) => s.finished > 0 },
];

const BATCH_GROUPING = '__batch__';
const THRESHOLD_KEY = 'creel-fe-threshold';
const DEFAULT_THRESHOLD = 3;

const pct = (n: number, of: number) => (of > 0 ? (n / of) * 100 : 0);

function FinishedBadge({ n, of }: { n: number; of: number }) {
    if (n <= 0) return null;
    return (
        <span
            className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400"
            title={`${n} of ${of} bobbins finished early`}
        >
            <span className="size-1.5 rounded-full border border-amber-500" />{n}
        </span>
    );
}

function quotaTone(s: BatchStat) {
    if (s.assigned > s.count) return { text: 'text-orange-700 dark:text-orange-400', bar: 'bg-orange-600' };
    if (s.assigned === s.count) return { text: 'text-emerald-700 dark:text-emerald-400', bar: 'bg-emerald-600' };
    if (s.assigned === 0) return { text: 'text-muted-foreground', bar: 'bg-muted-foreground' };
    return { text: 'text-amber-700 dark:text-amber-400', bar: 'bg-amber-500' };
}

/** What a batch would hold if the current selection were assigned to it. */
function afterAssign(s: BatchStat, selectedCount: number) {
    const after = s.assigned - s.inSelection + selectedCount;
    const diff = after - s.count;
    return `→ ${after}/${s.count} · ${diff > 0 ? `+${diff} over` : diff < 0 ? `needs ${-diff}` : 'full'}`;
}

function BatchRow({ stat, active, dimmed, assigning, selectedCount, onClick }: {
    stat: BatchStat; active: boolean; dimmed: boolean; assigning: boolean; selectedCount: number; onClick: () => void;
}) {
    const tone = quotaTone(stat);
    const meta = `${stat.material ?? '—'} · ${stat.net_weight.toFixed(0)} kg`;
    return (
        <button
            type="button"
            onClick={onClick}
            title={assigning ? `Assign ${selectedCount} bobbin${selectedCount !== 1 ? 's' : ''} to ${stat.batch}` : `Highlight ${stat.batch}`}
            className={`group flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors ${
                active ? 'bg-accent ring-1 ring-border' : 'hover:bg-accent'
            } ${dimmed ? 'opacity-50 hover:opacity-100' : ''} ${assigning ? 'hover:ring-2 hover:ring-primary' : ''}`}
        >
            <span className="size-3 shrink-0 rounded-[3px] border border-black/10" style={{ backgroundColor: stat.colorHex }} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-1.5">
                    <span className="truncate font-mono text-xs font-medium text-foreground">{stat.batch}</span>
                    <FinishedBadge n={stat.finished} of={stat.loaded} />
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                    {assigning ? (
                        <>
                            <span className="group-hover:hidden">{meta}</span>
                            <span className="hidden font-medium text-foreground group-hover:inline">{afterAssign(stat, selectedCount)}</span>
                        </>
                    ) : meta}
                </span>
            </span>
            <span className="flex w-[72px] shrink-0 flex-col items-end gap-1">
                <span className={`flex items-center gap-0.5 font-mono text-[11px] font-medium ${tone.text}`}>
                    {stat.assigned === stat.count && <Check className="size-3" />}
                    {stat.assigned}/{stat.count}
                </span>
                <span className="h-[3px] w-full overflow-hidden rounded-full bg-muted">
                    <span className={`block h-full ${tone.bar}`} style={{ width: `${Math.min(100, pct(stat.assigned, stat.count))}%` }} />
                </span>
            </span>
        </button>
    );
}

function GroupBlock({ group, stats, color, open, active, dimmed, threshold, assigning, selectedCount, onToggleOpen, onSelect, onAssign }: {
    group: BatchGroup; stats: BatchStat[]; color: string | undefined; open: boolean; active: boolean; dimmed: boolean;
    threshold: number; assigning: boolean; selectedCount: number;
    onToggleOpen: () => void; onSelect: () => void; onAssign: (batch: string) => void;
}) {
    const ratio = pct(group.finished, group.loaded);
    const flagged = group.loaded > 0 && ratio > threshold;
    const blank = group.value === BLANK_GROUP;
    return (
        <div className={`rounded-lg ${open ? 'border border-border bg-background' : ''} ${dimmed ? 'opacity-50 hover:opacity-100' : ''}`}>
            <div className={`flex items-center rounded-lg ${active ? 'bg-accent ring-1 ring-border' : ''}`}>
                <button
                    type="button"
                    onClick={onToggleOpen}
                    aria-expanded={open}
                    aria-label={`${open ? 'Collapse' : 'Expand'} ${group.value}`}
                    className="flex h-9 w-7 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
                >
                    {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                </button>
                <button
                    type="button"
                    onClick={onSelect}
                    title={`Highlight ${group.value} in 3D`}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-2 pr-2 text-left hover:bg-accent"
                >
                    <span className="size-3 shrink-0 rounded-[3px] border border-black/10" style={{ backgroundColor: color }} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className={`truncate font-mono text-xs font-semibold ${blank ? 'text-muted-foreground' : 'text-foreground'}`}>{group.value}</span>
                        <span className="text-[11px] text-muted-foreground">
                            {group.batches.length} batch{group.batches.length === 1 ? '' : 'es'} · {group.loaded} bobbins
                        </span>
                    </span>
                    <span className="flex w-[92px] shrink-0 flex-col items-end gap-1">
                        <span className={`font-mono text-[11px] font-medium ${flagged ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                            {group.loaded > 0 ? `${group.finished}/${group.loaded} · ${ratio.toFixed(1)}%` : '—'}
                        </span>
                        <span className="h-[3px] w-full overflow-hidden rounded-full bg-muted" title={`Bar is full at twice the ${threshold}% threshold`}>
                            <span className={`block h-full ${flagged ? 'bg-amber-500' : 'bg-muted-foreground/60'}`} style={{ width: `${Math.min(100, threshold > 0 ? (ratio / (threshold * 2)) * 100 : 100)}%` }} />
                        </span>
                    </span>
                </button>
            </div>
            {open && (
                <div className="flex flex-col gap-px pb-2 pl-7 pr-2">
                    {stats.map((s) => {
                        const tone = quotaTone(s);
                        const content = (
                            <>
                                <span className="truncate font-mono text-[11px] text-foreground">{s.batch}</span>
                                <span className="flex-1" />
                                {s.finished > 0 && <span className="text-[11px] text-amber-700 dark:text-amber-400">{s.finished} early</span>}
                                <span className={`w-12 text-right font-mono text-[11px] ${tone.text}`}>{s.assigned}/{s.count}</span>
                            </>
                        );
                        return assigning ? (
                            <button
                                key={s.batch}
                                type="button"
                                onClick={() => onAssign(s.batch)}
                                title={`Assign ${selectedCount} bobbin${selectedCount !== 1 ? 's' : ''} to ${s.batch} (${afterAssign(s, selectedCount)})`}
                                className="flex items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-accent hover:ring-2 hover:ring-primary"
                            >
                                {content}
                            </button>
                        ) : (
                            <div key={s.batch} className="flex items-center gap-2 px-1.5 py-1">{content}</div>
                        );
                    })}
                    {stats.length === 0 && <p className="px-1.5 py-1 text-[11px] text-muted-foreground">No batches match the filter.</p>}
                </div>
            )}
        </div>
    );
}

function BatchPanel({
    stats, fields, groupBy, groups, colors, highlighted, selectedGroup, selectedCount, unloaded, beyond, cols, searchRef,
    onGroupBy, onSelectBatch, onSelectGroup, onClearHighlight, onAssign,
}: {
    stats: BatchStat[];
    fields: string[];
    groupBy: string | null;
    groups: BatchGroup[];
    colors: Map<string, string>;
    highlighted: Set<string> | null;
    selectedGroup: string | null;
    selectedCount: number;
    unloaded: number;
    beyond: number;
    cols: number;
    searchRef: RefObject<HTMLInputElement | null>;
    onGroupBy: (field: string | null) => void;
    onSelectBatch: (batch: string) => void;
    onSelectGroup: (value: string) => void;
    onClearHighlight: () => void;
    onAssign: (batch: string) => void;
}) {
    const [search, setSearch]         = useState('');
    const [filter, setFilter]         = useState<StatusFilter>('all');
    const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
    const [threshold, setThreshold]   = useState(() => loadFromLocalStorage<number>(THRESHOLD_KEY, DEFAULT_THRESHOLD));
    const [thresholdText, setThresholdText] = useState(String(threshold));

    const assigning = selectedCount > 0;
    const q = search.trim().toLowerCase();
    const filterTest = STATUS_FILTERS.find((f) => f.value === filter)!.test;
    const visible = stats.filter((s) => filterTest(s) && (!q || s.batch.toLowerCase().includes(q) || (s.material ?? '').toLowerCase().includes(q)));
    const visibleSet = new Set(visible.map((s) => s.batch));
    const byBatch = new Map(stats.map((s) => [s.batch, s]));

    const totalFinished = stats.reduce((n, s) => n + s.finished, 0);
    const totalLoaded   = stats.reduce((n, s) => n + s.loaded, 0);

    const changeThreshold = (text: string) => {
        setThresholdText(text);
        const n = parseFloat(text);
        if (!isNaN(n) && n >= 0 && n <= 100) {
            setThreshold(n);
            saveToLocalStorage(THRESHOLD_KEY, n);
        }
    };

    const toggleOpen = (value: string) =>
        setOpenGroups((prev) => {
            const next = new Set(prev);
            if (next.has(value)) next.delete(value);
            else next.add(value);
            return next;
        });

    return (
        <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-sidebar">
            <div className="flex flex-col gap-2.5 px-4 pb-3 pt-3.5">
                <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">{groupBy ?? 'Batches'}</h2>
                    <span className="rounded-full bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">{groupBy ? groups.length : stats.length}</span>
                    <span className="flex-1" />
                    {fields.length > 0 && (
                        <Select value={groupBy ?? BATCH_GROUPING} onValueChange={(v) => onGroupBy(v === BATCH_GROUPING ? null : v)}>
                            <SelectTrigger className="h-7 w-auto gap-1.5 bg-background text-xs" aria-label="Group batches by">
                                <span className="text-muted-foreground">Group</span><SelectValue />
                            </SelectTrigger>
                            <SelectContent align="end">
                                <SelectItem value={BATCH_GROUPING} className="text-xs">Batch</SelectItem>
                                {fields.map((f) => <SelectItem key={f} value={f} className="text-xs">{f}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    )}
                </div>
                <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        ref={searchRef}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search batch, material…"
                        aria-label="Search batches"
                        className="h-8 bg-background pl-8 text-xs"
                    />
                </div>
                <div className="flex flex-wrap gap-1" role="group" aria-label="Filter batches">
                    {STATUS_FILTERS.map((f) => {
                        const on = filter === f.value;
                        return (
                            <button
                                key={f.value}
                                type="button"
                                aria-pressed={on}
                                onClick={() => setFilter(f.value)}
                                className={`flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
                                    on ? 'bg-primary text-primary-foreground' : 'border border-border text-foreground hover:bg-accent'
                                }`}
                            >
                                {f.label}
                                <span className={`text-[11px] ${on ? 'opacity-70' : 'text-muted-foreground'}`}>{stats.filter(f.test).length}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {assigning && (
                <div className="flex items-center gap-2.5 border-y border-yellow-400/40 bg-yellow-400/15 px-4 py-2.5">
                    <MousePointerClick className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />
                    <div className="min-w-0">
                        <p className="text-xs font-semibold">Pick a batch for {selectedCount} bobbin{selectedCount !== 1 ? 's' : ''}</p>
                        <p className="text-[11px] text-muted-foreground">Click a batch below · Esc cancels</p>
                    </div>
                </div>
            )}

            <div className="flex items-center border-y border-border px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <span>{groupBy ?? 'Batch'}</span>
                <span className="flex-1" />
                <span>{groupBy ? 'Finished early' : 'Loaded / quota'}</span>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
                {groupBy ? (
                    <>
                        <div className="flex items-center gap-2 px-2 pb-1 pt-2 text-xs">
                            <span className="font-semibold">All {groupBy}</span>
                            <span className="flex-1" />
                            <span className={`font-mono text-[11px] font-medium ${pct(totalFinished, totalLoaded) > threshold ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                                {totalFinished} / {totalLoaded} · {pct(totalFinished, totalLoaded).toFixed(1)}%
                            </span>
                        </div>
                        <label className="flex items-center gap-2 px-2 pb-2.5 text-xs text-muted-foreground">
                            <Flag className="size-3.5 text-amber-600" />
                            Flag above
                            <span className="relative">
                                <Input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step={0.5}
                                    value={thresholdText}
                                    onChange={(e) => changeThreshold(e.target.value)}
                                    aria-label="Finished-early threshold, percent"
                                    className="h-7 w-[72px] bg-background pr-6 font-mono text-xs"
                                />
                                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2">%</span>
                            </span>
                            <span className="ml-auto text-[11px]">Saved in this browser</span>
                        </label>
                        <div className="flex flex-col gap-1">
                            {groups
                                .filter((g) => g.batches.some((b) => visibleSet.has(b)) || (!q && filter === 'all'))
                                .map((g) => (
                                    <GroupBlock
                                        key={g.value}
                                        group={g}
                                        stats={g.batches.filter((b) => visibleSet.has(b)).map((b) => byBatch.get(b)!)}
                                        color={colors.get(g.batches[0])}
                                        open={openGroups.has(g.value)}
                                        active={selectedGroup === g.value}
                                        dimmed={selectedGroup !== null && selectedGroup !== g.value}
                                        threshold={threshold}
                                        assigning={assigning}
                                        selectedCount={selectedCount}
                                        onToggleOpen={() => toggleOpen(g.value)}
                                        onSelect={() => onSelectGroup(g.value)}
                                        onAssign={onAssign}
                                    />
                                ))}
                        </div>
                    </>
                ) : (
                    <div className="flex flex-col gap-px">
                        {visible.map((s) => (
                            <BatchRow
                                key={s.batch}
                                stat={s}
                                active={highlighted?.has(s.batch) ?? false}
                                dimmed={!assigning && highlighted !== null && !highlighted.has(s.batch)}
                                assigning={assigning}
                                selectedCount={selectedCount}
                                onClick={() => (assigning ? onAssign(s.batch) : onSelectBatch(s.batch))}
                            />
                        ))}
                        {visible.length === 0 && (
                            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                                {stats.length === 0 ? 'No batches in this record.' : 'No batches match.'}
                            </p>
                        )}
                    </div>
                )}
            </div>

            <div className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                <span className="size-3 shrink-0 rounded-[3px] border border-border bg-slate-200" />
                {unloaded} position{unloaded !== 1 ? 's' : ''} unloaded
                {beyond > 0 && (
                    <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400" title="This creel type has fewer columns. The positions are kept; change the creel type in Specs to see them.">
                        <TriangleAlert className="size-3" />{beyond} past col {cols} hidden
                    </span>
                )}
                <span className="flex-1" />
                {highlighted && (
                    <button type="button" onClick={onClearHighlight} className="font-medium text-foreground underline-offset-2 hover:underline">
                        Clear highlight
                    </button>
                )}
            </div>
        </aside>
    );
}

// ── Page ──────────────────────────────────────────────────────────────────────

function Kpi({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
    return (
        <div className="flex flex-col">
            <span className="text-[11px] text-muted-foreground">{label}</span>
            <span className={`text-[13px] font-semibold tabular-nums ${tone ?? 'text-foreground'}`}>{value}</span>
        </div>
    );
}

const overlayCard = 'rounded-lg border border-border bg-background/95 shadow-md backdrop-blur-sm';

export default function CreelViewer({ record, finishedPositions }: Props) {
    const [rawBatches, setRawBatches]           = useState<RawBatch[]>(record.raw_batches ?? []);
    const [assignedBatches, setAssignedBatches] = useState<AssignedBatch[]>(
        () => (record.batches ?? []).map((b) => ({ batch: b.batch, positions: b.positions ?? [] })),
    );
    const [pendingBatches, setPendingBatches]   = useState<AssignedBatch[] | null>(null);
    const [selectedPositions, setSelectedPositions] = useState<Set<string>>(new Set());
    const [visibleSides, setVisibleSides]       = useState<SideName[]>([...ALL_SIDES]);
    const [selectMode, setSelectMode]           = useState(false);
    const [rawEditOpen, setRawEditOpen]         = useState(false);
    const [specsOpen, setSpecsOpen]             = useState(false);
    const [projectionOpen, setProjectionOpen]   = useState(false);
    const [focusPosition, setFocusPosition]     = useState<BatchPosition | null>(null);
    const [cordLayout, setCordLayout]           = useState<Layout | null>(null);
    const [specs, setSpecs] = useState<Specs>(() => ({
        df_width:            record.metadata?.df_width ?? null,
        gf_width:            record.metadata?.gf_width ?? null,
        standard_total_ends: record.metadata?.standard_total_ends ?? null,
        creel_type:          record.metadata?.creel_type ?? null,
    }));
    // The creel type sets how many columns exist; records without one keep the full 110-column view.
    const creelType = creelTypeFor(specs.creel_type, specs.standard_total_ends);
    const cols = creelType?.cols ?? COLS;
    const totalPositions = cols * ROWS_ORDER.length * ALL_SIDES.length;
    const [saving, setSaving]                   = useState(false);
    const [saveError, setSaveError]             = useState<string | null>(null);
    const [groupByRaw, setGroupBy]              = useState<string | null>(null);
    const [selectedBatch, setSelectedBatch]     = useState<string | null>(null);
    const [selectedGroup, setSelectedGroup]     = useState<string | null>(null);
    const searchRef = useRef<HTMLInputElement>(null);

    const displayBatches = pendingBatches ?? assignedBatches;

    // Merge raw XLSX metadata with current position assignments for the 3D viewer.
    // useMemo keeps the array reference stable so SceneWrapper's React.memo can
    // prevent Canvas re-renders when only tooltip state changes.
    const batchItems = useMemo<BatchItem[]>(() => rawBatches.map((rb) => {
        const assigned = displayBatches.find((b) => b.batch === rb.batch);
        return {
            batch:      rb.batch,
            net_weight: rb.net_weight,
            creel_side: rb.creel_side,
            creel_from: rb.creel_from,
            creel_to:   rb.creel_to,
            count:      rb.count,
            material:   rb.material ?? null,
            custom:     rb.custom ?? {},
            positions:  assigned?.positions ?? [],
        };
    }), [rawBatches, displayBatches]);

    // ── Legend state: grouping, colours, highlight (drives both the panel and the 3D view)
    const fields  = useMemo(() => [...new Set(batchItems.flatMap((b) => Object.keys(b.custom)))], [batchItems]);
    const groupBy = groupByRaw && fields.includes(groupByRaw) ? groupByRaw : null; // field may have been removed
    const counts  = useMemo(() => countBobbins(batchItems, finishedPositions), [batchItems, finishedPositions]);
    const groups  = useMemo(() => (groupBy ? groupBatches(batchItems, groupBy, counts) : []), [batchItems, groupBy, counts]);

    // Bobbin colours: per batch, or one colour per group when grouping by a field.
    const colors = useMemo(() => {
        const m = new Map<string, string>();
        if (groupBy) groups.forEach((g, gi) => g.batches.forEach((b) => m.set(b, PALETTE_HEX[gi % PALETTE_HEX.length])));
        else batchItems.forEach((b, i) => m.set(b.batch, PALETTE_HEX[i % PALETTE_HEX.length]));
        return m;
    }, [batchItems, groupBy, groups]);

    // Batches to make glow: one clicked batch (batch mode) or every batch in the clicked group.
    const highlighted = useMemo<Set<string> | null>(() => {
        if (groupBy) {
            const g = groups.find((x) => x.value === selectedGroup);
            return g ? new Set(g.batches) : null;
        }
        return selectedBatch ? new Set([selectedBatch]) : null;
    }, [groupBy, groups, selectedGroup, selectedBatch]);

    const handleGroupBy = (field: string | null) => {
        setSelectedBatch(null);
        setSelectedGroup(null);
        setGroupBy(field);
    };
    const clearHighlight = () => { setSelectedBatch(null); setSelectedGroup(null); };

    const stats = useMemo<BatchStat[]>(() => batchItems.map((b) => ({
        batch:       b.batch,
        material:    b.material,
        net_weight:  b.net_weight,
        count:       b.count,
        assigned:    b.positions.length,
        inSelection: b.positions.filter((p) => selectedPositions.has(posKey(p))).length,
        finished:    counts.get(b.batch)?.finished ?? 0,
        loaded:      counts.get(b.batch)?.loaded ?? 0,
        colorHex:    colors.get(b.batch) ?? PALETTE_HEX[0],
    })), [batchItems, counts, colors, selectedPositions]);

    // Batch feeding each position (first batch wins, as in the 3D view), split at the creel's last column.
    const { owner, loadedKeys, beyond } = useMemo(() => {
        const owner = new Map<string, string>(), loadedKeys = new Set<string>(), past = new Set<string>();
        displayBatches.forEach((b) => b.positions.forEach((p) => {
            const k = posKey(p);
            if (p.column > cols) { past.add(k); return; }
            loadedKeys.add(k);
            if (!owner.has(k)) owner.set(k, b.batch);
        }));
        return { owner, loadedKeys, beyond: past.size };
    }, [displayBatches, cols]);
    const occupied = loadedKeys.size;
    const finishedMeters = useMemo(() => new Map(finishedPositions.map((p) => [`${p.side}:${p.column}:${p.row}`, p.meters])), [finishedPositions]);
    const cordLabel = useCallback((pos: BatchPosition) => {
        const c = cordLayout && cordsOf(posKey(pos), cordLayout);
        return c ? `LH ${c.cLH} · RH ${c.cRH}` : null;
    }, [cordLayout]);
    const totalFinished = stats.reduce((n, s) => n + s.finished, 0);
    const totalLoaded   = stats.reduce((n, s) => n + s.loaded, 0);

    // Positions whose owning batch differs from what is saved.
    const changedCount = useMemo(() => {
        if (!pendingBatches) return 0;
        const owners = (bs: AssignedBatch[]) => {
            const m = new Map<string, string>();
            bs.forEach((b) => b.positions.forEach((p) => { const k = posKey(p); if (!m.has(k)) m.set(k, b.batch); }));
            return m;
        };
        const a = owners(assignedBatches);
        const b = owners(pendingBatches);
        let n = 0;
        new Set([...a.keys(), ...b.keys()]).forEach((k) => { if (a.get(k) !== b.get(k)) n++; });
        return n;
    }, [assignedBatches, pendingBatches]);

    const handleRangeSelect = useCallback(
        (positions: BatchPosition[]) => {
            setSelectedPositions((prev) => {
                const next = new Set(prev);
                positions.forEach((p) => next.add(posKey(p)));
                return next;
            });
        },
        [],
    );

    const handlePositionToggle = useCallback((pos: BatchPosition) => {
        const key = posKey(pos);
        setSelectedPositions((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    }, []);

    const handleAssignSelected = useCallback(
        (batchId: string | null) => {
            if (selectedPositions.size === 0) return;
            const keys = new Set(selectedPositions);
            const parsedPositions: BatchPosition[] = [];
            keys.forEach((key) => {
                const [side, col, row] = key.split(':');
                parsedPositions.push({
                    side:   side as BatchPosition['side'],
                    column: parseInt(col),
                    row:    row   as BatchPosition['row'],
                });
            });
            setPendingBatches((prev) => {
                const base = prev ?? assignedBatches;
                return base.map((b) => {
                    const without = b.positions.filter((p) => !keys.has(posKey(p)));
                    const withPos = batchId === b.batch ? [...without, ...parsedPositions] : without;
                    return { ...b, positions: withPos };
                });
            });
            setSelectedPositions(new Set());
        },
        [selectedPositions, assignedBatches],
    );

    // Esc clears the selection (open dialogs handle Esc themselves).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !rawEditOpen && !specsOpen) setSelectedPositions(new Set());
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [rawEditOpen, specsOpen]);

    const handleSavePositions = async () => {
        if (!pendingBatches) return;
        setSaving(true);
        setSaveError(null);
        try {
            const csrf = await axios.get('/csrf-token');
            const res  = await axios.patch(
                `/creel-records/${record.id}/positions`,
                { batches: pendingBatches.map((b) => ({ batch: b.batch, positions: b.positions })) },
                { headers: { 'X-CSRF-TOKEN': csrf.data.csrfToken } },
            );
            setAssignedBatches(
                (res.data.batches ?? []).map((b: { batch: string; positions?: BatchPosition[] }) => ({
                    batch:     b.batch,
                    positions: b.positions ?? [],
                })),
            );
            setPendingBatches(null);
        } catch (err: unknown) {
            setSaveError(
                axios.isAxiosError(err) && err.response?.data?.message
                    ? err.response.data.message
                    : 'Save failed. Please try again.',
            );
        } finally {
            setSaving(false);
        }
    };

    // "All" shows every side; picking one side from "All" isolates it, after that sides toggle.
    const allSides = visibleSides.length === ALL_SIDES.length;
    const pickSide = (side: SideName | 'all') => {
        if (side === 'all') return setVisibleSides([...ALL_SIDES]);
        setVisibleSides((prev) =>
            prev.length === ALL_SIDES.length ? [side]
                : prev.includes(side) ? (prev.length > 1 ? prev.filter((s) => s !== side) : prev)
                : [...prev, side],
        );
    };

    // The viewer opens in its own tab; fall back to the list when the tab can't close itself.
    const closeViewer = () => {
        if (window.opener) window.close();
        else window.location.href = '/creel-visualization';
    };

    const isDirty = pendingBatches !== null;
    const meta = [record.date_string, record.operator, record.metadata?.file_name].filter(Boolean).join(' · ');

    return (
        <div className="flex h-screen flex-col overflow-hidden bg-background">
            <Head title={`Creel — ${record.order_number}`} />

            {/* ── Top bar ── */}
            <header className="flex h-14 shrink-0 items-center gap-4 border-b border-border px-4">
                <Button variant="outline" size="icon" className="size-8" onClick={closeViewer} aria-label="Close viewer" title="Close viewer">
                    <ArrowLeft />
                </Button>
                <div className="min-w-0">
                    <div className="flex items-center gap-2">
                        <h1 className="font-mono text-[15px] font-semibold">{record.order_number}</h1>
                        {record.machine && <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium">{record.machine}</span>}
                    </div>
                    {meta && <p className="truncate text-xs text-muted-foreground">{meta}</p>}
                </div>
                <span className="h-7 w-px bg-border" />
                <div className="flex items-center gap-5">
                    <Kpi label="Batches" value={rawBatches.length} />
                    <Kpi label="Loaded" value={`${occupied.toLocaleString()} / ${totalPositions.toLocaleString()}`} />
                    {record.metadata?.total_weight != null && <Kpi label="Net weight" value={`${Math.round(record.metadata.total_weight).toLocaleString()} kg`} />}
                    <Kpi
                        label="Finished early"
                        value={finishedPositions.length > 0 ? `${totalFinished} · ${pct(totalFinished, totalLoaded).toFixed(1)}%` : 'No data'}
                        tone={finishedPositions.length > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}
                    />
                </div>
                <span className="flex-1" />
                <Button variant="outline" size="sm" onClick={() => setSpecsOpen(true)}><SlidersHorizontal />Specs</Button>
                <Button variant="outline" size="sm" onClick={() => setRawEditOpen(true)}><Table2 />Raw data</Button>
                <Button variant={projectionOpen ? 'secondary' : 'outline'} size="sm" aria-pressed={projectionOpen} onClick={() => setProjectionOpen((o) => !o)}>
                    <Ruler />Projection
                </Button>
                {isDirty && (
                    <>
                        <span className="h-7 w-px bg-border" />
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span className="size-1.5 rounded-full bg-amber-500" />
                            {changedCount > 0 ? `${changedCount} bobbin${changedCount !== 1 ? 's' : ''} changed` : 'Unsaved changes'}
                        </span>
                        <Button variant="ghost" size="sm" onClick={() => setPendingBatches(null)} disabled={saving}>Discard</Button>
                        <Button size="sm" onClick={handleSavePositions} disabled={saving}>
                            {saving ? <Loader2 className="animate-spin" /> : <Save />}
                            Save
                        </Button>
                    </>
                )}
            </header>

            {/* ── Body ── */}
            <div className="flex min-h-0 flex-1">
                <BatchPanel
                    stats={stats}
                    fields={fields}
                    groupBy={groupBy}
                    groups={groups}
                    colors={colors}
                    highlighted={highlighted}
                    selectedGroup={selectedGroup}
                    selectedCount={selectedPositions.size}
                    unloaded={totalPositions - occupied}
                    beyond={beyond}
                    cols={cols}
                    searchRef={searchRef}
                    onGroupBy={handleGroupBy}
                    onSelectBatch={(b) => setSelectedBatch((prev) => (prev === b ? null : b))}
                    onSelectGroup={(v) => setSelectedGroup((prev) => (prev === v ? null : v))}
                    onClearHighlight={clearHighlight}
                    onAssign={handleAssignSelected}
                />

                <div className="flex min-w-0 flex-1 flex-col">
                <div className="relative min-h-0 flex-1">
                    <Creel3DViewer
                        batches={batchItems}
                        colors={colors}
                        highlighted={highlighted}
                        finishedPositions={finishedPositions}
                        visibleSides={visibleSides}
                        selectedPositions={selectedPositions}
                        onPositionToggle={selectMode ? handlePositionToggle : undefined}
                        cols={cols}
                        focusPosition={projectionOpen ? focusPosition : null}
                        cordLabel={projectionOpen ? cordLabel : undefined}
                    />

                    <div className={`absolute left-3 top-3 z-10 flex items-center gap-2 py-1 pl-2.5 pr-1 ${overlayCard}`}>
                        <span className="text-xs text-muted-foreground">Sides</span>
                        <Segmented<SideName | 'all'>
                            label="Visible sides"
                            items={[{ value: 'all', label: 'All' }, ...ALL_SIDES.map((s) => ({ value: s, label: <span className="font-mono">{s}</span> }))]}
                            active={(v) => (v === 'all' ? allSides : !allSides && visibleSides.includes(v))}
                            onPick={pickSide}
                        />
                    </div>

                    <div className={`absolute left-1/2 top-3 z-10 -translate-x-1/2 p-1 ${overlayCard}`}>
                        <Segmented
                            label="Interaction mode"
                            size="md"
                            items={[
                                { value: 'inspect', label: <><Rotate3d className="size-3.5" />Inspect</>, title: 'Rotate and hover without selecting' },
                                { value: 'select',  label: <><SquareDashedMousePointer className="size-3.5" />Select</>, title: 'Click bobbins to select them for assigning' },
                            ]}
                            active={(m) => (m === 'select') === selectMode}
                            onPick={(m) => setSelectMode(m === 'select')}
                        />
                    </div>

                    {selectMode && (
                        <ColsContext.Provider value={cols}>
                            <SelectionToolbar
                                selectedCount={selectedPositions.size}
                                onAdd={handleRangeSelect}
                                onClear={() => setSelectedPositions(new Set())}
                                onUnload={() => handleAssignSelected(null)}
                                onAssign={() => searchRef.current?.focus()}
                            />
                        </ColsContext.Provider>
                    )}

                    {saveError && (
                        <div className="absolute left-1/2 top-16 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border border-destructive/30 bg-background px-3 py-2 text-xs text-destructive shadow-md">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            {saveError}
                        </div>
                    )}
                </div>

                {projectionOpen && (
                    <CordProjectionPanel
                        recordId={record.id}
                        cfg={creelType}
                        loaded={loadedKeys}
                        owner={owner}
                        colors={colors}
                        finished={finishedMeters}
                        width={fabricWidthCm(specs.gf_width ?? specs.df_width)}
                        totalEnds={specs.standard_total_ends}
                        beyond={beyond}
                        onFocus={setFocusPosition}
                        onLayout={setCordLayout}
                        onOpenSpecs={() => setSpecsOpen(true)}
                        onClose={() => setProjectionOpen(false)}
                    />
                )}
                </div>
            </div>

            <SpecsDialog
                open={specsOpen}
                onOpenChange={setSpecsOpen}
                recordId={record.id}
                initial={specs}
                onSaved={setSpecs}
            />

            {rawEditOpen && (
                <RawDataDialog
                    recordId={record.id}
                    initialRaw={rawBatches}
                    onSaved={(updated) => { setRawBatches(updated); setRawEditOpen(false); }}
                    onClose={() => setRawEditOpen(false)}
                />
            )}
        </div>
    );
}
