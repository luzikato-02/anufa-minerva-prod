import {
    Field,
    NativeSelect,
    ReedGradeBadge,
} from '@/components/reeds/reed-status';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { usePermissions } from '@/lib/permissions';
import {
    fmt,
    fmtDate,
    reedApi,
    specLabel,
    type MatchResult,
    type ReedOptions,
} from '@/lib/reeds';
import { useState, type FormEvent } from 'react';

/**
 * "Which reed do I take for this style change?" — ranked ready reeds of a spec, with where they are. The style
 * and loom are optional and only recorded on the reservation.
 */
export function ReedMatchDialog({
    options,
    onClose,
    onOpenReed,
    onReserved,
}: {
    options: ReedOptions | null;
    onClose: () => void;
    onOpenReed: (id: number) => void;
    onReserved: () => void;
}) {
    const { can } = usePermissions();
    const [specId, setSpecId] = useState('');
    const [style, setStyle] = useState('');
    const [loom, setLoom] = useState('');
    const [result, setResult] = useState<MatchResult | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const find = async (e?: FormEvent) => {
        e?.preventDefault();
        if (!specId) return setError('Pick the reed spec.');
        setBusy(true);
        setError(null);
        try {
            setResult(
                await reedApi.match(Number(specId), loom.trim() || undefined),
            );
        } catch (err) {
            setResult(null);
            setError((err as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const reserve = async (id: number, serial: string) => {
        setError(null);
        try {
            await reedApi.act(id, 'reserve', {
                fabric_style: style.trim() || null,
                loom_number: loom.trim() || null,
            });
            setNotice(
                `Reed ${serial} is reserved${loom.trim() ? ` for loom ${loom.trim()}` : ''}.`,
            );
            onReserved();
            void find();
        } catch (err) {
            setError((err as Error).message);
        }
    };

    return (
        <Dialog open onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>Find a reed for a spec</DialogTitle>
                    <DialogDescription>
                        In-stock reeds of the spec, grade A first, then the
                        least worn. Style and loom are saved with a reservation.
                    </DialogDescription>
                </DialogHeader>
                <form
                    onSubmit={find}
                    className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_9rem_7rem_auto]"
                >
                    <Field label="Reed spec" htmlFor="rm-spec">
                        <NativeSelect
                            id="rm-spec"
                            value={specId}
                            onChange={setSpecId}
                        >
                            <option value="">Pick a spec</option>
                            {(options?.specs ?? []).map((s) => (
                                <option key={s.id} value={s.id}>
                                    {specLabel(s)}
                                    {s.description ? ` · ${s.description}` : ''}
                                </option>
                            ))}
                        </NativeSelect>
                    </Field>
                    <Field label="Fabric style" htmlFor="rm-style">
                        <Input
                            id="rm-style"
                            value={style}
                            maxLength={100}
                            list="rm-style-options"
                            autoComplete="off"
                            placeholder="optional"
                            onChange={(e) => setStyle(e.target.value)}
                        />
                        <datalist id="rm-style-options">
                            {(options?.recent_styles ?? []).map((s) => (
                                <option key={s} value={s} />
                            ))}
                        </datalist>
                    </Field>
                    <Field label="Loom" htmlFor="rm-loom">
                        <Input
                            id="rm-loom"
                            value={loom}
                            placeholder="optional"
                            onChange={(e) => setLoom(e.target.value)}
                        />
                    </Field>
                    <Button type="submit" disabled={busy}>
                        {busy ? 'Finding…' : 'Find'}
                    </Button>
                </form>

                {error && (
                    <Alert variant="destructive" role="alert">
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                )}
                {notice && (
                    <p
                        role="status"
                        className="text-sm text-emerald-700 dark:text-emerald-400"
                    >
                        {notice}
                    </p>
                )}

                {result && (
                    <div className="space-y-2">
                        <p className="text-xs text-muted-foreground">
                            <b className="text-foreground">
                                {specLabel(result.spec)}
                            </b>
                            {result.spec.description
                                ? ` · ${result.spec.description}`
                                : ''}
                            .{' '}
                            {result.mounted_on_loom && (
                                <>
                                    Loom {loom} still has reed{' '}
                                    {result.mounted_on_loom.serial_no} mounted.
                                    Return it first.{' '}
                                </>
                            )}
                            {result.reserved.length > 0 && (
                                <>
                                    Already reserved:{' '}
                                    {result.reserved
                                        .map(
                                            (r) =>
                                                `${r.serial_no}${r.loom_number || r.fabric_style ? ` (${[r.loom_number, r.fabric_style].filter(Boolean).join(', ')})` : ''}`,
                                        )
                                        .join(', ')}
                                    .
                                </>
                            )}
                        </p>
                        <div className="max-h-80 overflow-auto rounded-lg border">
                            <Table size="dense" aria-label="Matching reeds">
                                <TableHeader>
                                    <TableRow className="hover:bg-transparent">
                                        <TableHead>Reed</TableHead>
                                        <TableHead>Grade</TableHead>
                                        <TableHead>Location</TableHead>
                                        <TableHead className="text-right">
                                            Meters woven
                                        </TableHead>
                                        <TableHead>Last inspected</TableHead>
                                        <TableHead>
                                            <span className="sr-only">
                                                Actions
                                            </span>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {result.candidates.length === 0 ? (
                                        <TableRow className="hover:bg-transparent">
                                            <TableCell
                                                colSpan={6}
                                                className="h-20 text-center text-muted-foreground"
                                            >
                                                No grade A or B reed of this
                                                spec is in stock.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        result.candidates.map((r, i) => (
                                            <TableRow key={r.id}>
                                                <TableCell>
                                                    <button
                                                        type="button"
                                                        className="font-mono underline-offset-2 hover:underline"
                                                        onClick={() =>
                                                            onOpenReed(r.id)
                                                        }
                                                    >
                                                        {r.serial_no}
                                                    </button>
                                                    {i === 0 && (
                                                        <span className="ml-2 text-xs text-emerald-700 dark:text-emerald-400">
                                                            best
                                                        </span>
                                                    )}
                                                </TableCell>
                                                <TableCell>
                                                    <ReedGradeBadge
                                                        grade={r.grade}
                                                    />
                                                </TableCell>
                                                <TableCell className="font-medium">
                                                    {r.location?.code ?? '—'}
                                                </TableCell>
                                                <TableCell className="text-right tabular-nums">
                                                    {fmt(r.meters_woven)}
                                                </TableCell>
                                                <TableCell className="tabular-nums">
                                                    {fmtDate(
                                                        r.last_inspected_at,
                                                    )}
                                                </TableCell>
                                                <TableCell className="py-0 text-right">
                                                    {can('reeds.operate') && (
                                                        <Button
                                                            size="xs"
                                                            variant="outline"
                                                            onClick={() =>
                                                                void reserve(
                                                                    r.id,
                                                                    r.serial_no,
                                                                )
                                                            }
                                                        >
                                                            Reserve
                                                        </Button>
                                                    )}
                                                </TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
