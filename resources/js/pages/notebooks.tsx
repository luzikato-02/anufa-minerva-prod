import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import AppLayout from '@/layouts/app-layout';
import { fmtWhen, notebookApi, type Notebook } from '@/lib/notebooks';
import { usePermissions } from '@/lib/permissions';
import { type BreadcrumbItem } from '@/types';
import { Head, Link, router } from '@inertiajs/react';
import { PencilIcon, PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

const breadcrumbs: BreadcrumbItem[] = [
    { title: 'Notebooks', href: '/notebooks' },
];

export default function Notebooks({
    enabled,
    roles,
}: {
    enabled: boolean;
    roles: string[];
}) {
    const { can } = usePermissions();
    const canEdit = can('notebooks.edit');
    const [rows, setRows] = useState<Notebook[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [editing, setEditing] = useState<Notebook | null>(null);
    const [deleting, setDeleting] = useState<Notebook | null>(null);

    const load = useCallback(() => {
        notebookApi
            .list()
            .then(setRows)
            .catch((e: Error) => setError(e.message));
    }, []);
    useEffect(load, [load]);

    const run = async (action: () => Promise<unknown>) => {
        setError(null);
        try {
            await action();
            load();
        } catch (e) {
            setError((e as Error).message);
        }
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="Notebooks" />
            <div className="flex min-w-0 flex-1 flex-col gap-(--density-gutter) p-4">
                <PageHeader
                    title="Notebooks"
                    meta={
                        canEdit
                            ? 'Python notebooks on Minerva data, read-only'
                            : 'Published notebooks'
                    }
                    actions={
                        canEdit && (
                            <Button size="sm" onClick={() => setCreating(true)}>
                                <PlusIcon />
                                New notebook
                            </Button>
                        )
                    }
                />

                {error && (
                    <Alert variant="destructive">
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                )}

                {rows === null ? (
                    <p className="text-sm text-muted-foreground">Loading…</p>
                ) : rows.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {canEdit
                            ? 'No notebooks yet. Create one to start.'
                            : 'No notebooks have been published for you yet.'}
                    </p>
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Notebook</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead>Published</TableHead>
                                {canEdit && <TableHead>Visible to</TableHead>}
                                <TableHead className="text-right">
                                    <span className="sr-only">Actions</span>
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {rows.map((n) => (
                                <TableRow key={n.id}>
                                    <TableCell className="max-w-md">
                                        <div className="font-medium">
                                            {n.title}
                                        </div>
                                        {n.description && (
                                            <div className="truncate text-xs text-muted-foreground">
                                                {n.description}
                                            </div>
                                        )}
                                    </TableCell>
                                    <TableCell>
                                        <StatusBadge notebook={n} />
                                    </TableCell>
                                    <TableCell className="text-xs text-muted-foreground">
                                        {n.published_at
                                            ? `${fmtWhen(n.published_at)}${n.published_by ? ` · ${n.published_by}` : ''}`
                                            : '—'}
                                    </TableCell>
                                    {canEdit && (
                                        <TableCell className="text-xs text-muted-foreground">
                                            {n.visible_roles?.length
                                                ? n.visible_roles.join(', ')
                                                : 'Everyone with access'}
                                        </TableCell>
                                    )}
                                    <TableCell>
                                        <div className="flex justify-end gap-1">
                                            {n.published_at && (
                                                <Button
                                                    asChild
                                                    size="sm"
                                                    variant="outline"
                                                >
                                                    <Link
                                                        href={`/notebooks/${n.slug}`}
                                                    >
                                                        <PlayIcon />
                                                        Open
                                                    </Link>
                                                </Button>
                                            )}
                                            {canEdit && (
                                                <>
                                                    <Button
                                                        asChild
                                                        size="sm"
                                                        variant="outline"
                                                    >
                                                        <Link
                                                            href={`/notebooks/${n.slug}/edit`}
                                                        >
                                                            Edit code
                                                        </Link>
                                                    </Button>
                                                    <Button
                                                        size="icon"
                                                        variant="ghost"
                                                        aria-label={`Details of ${n.title}`}
                                                        onClick={() =>
                                                            setEditing(n)
                                                        }
                                                    >
                                                        <PencilIcon />
                                                    </Button>
                                                    <Button
                                                        size="icon"
                                                        variant="ghost"
                                                        aria-label={`Delete ${n.title}`}
                                                        onClick={() =>
                                                            setDeleting(n)
                                                        }
                                                    >
                                                        <Trash2Icon />
                                                    </Button>
                                                </>
                                            )}
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}

                {!enabled && canEdit && (
                    <p className="text-xs text-muted-foreground">
                        The marimo services are not enabled on this server, so
                        notebooks can be listed but not opened.
                    </p>
                )}
            </div>

            {canEdit && (
                <DetailsDialog
                    open={creating || editing !== null}
                    notebook={editing}
                    roles={roles}
                    onClose={() => {
                        setCreating(false);
                        setEditing(null);
                    }}
                    onSaved={(n, isNew) => {
                        setCreating(false);
                        setEditing(null);
                        if (isNew) router.visit(`/notebooks/${n.slug}/edit`);
                        else load();
                    }}
                />
            )}

            <AlertDialog
                open={deleting !== null}
                onOpenChange={(o) => !o && setDeleting(null)}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            Delete “{deleting?.title}”?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            This removes the notebook’s code and its published
                            app. Only the nightly backup keeps a copy.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Keep it</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                const n = deleting;
                                setDeleting(null);
                                if (n) run(() => notebookApi.remove(n.id));
                            }}
                        >
                            Delete notebook
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </AppLayout>
    );
}

function StatusBadge({ notebook: n }: { notebook: Notebook }) {
    if (n.file_missing)
        return <Badge variant="destructive">File missing</Badge>;
    if (!n.published_at) return <Badge variant="outline">Draft</Badge>;
    if (n.stale)
        return <Badge variant="secondary">Published · unpublished edits</Badge>;
    return <Badge>Published</Badge>;
}

function DetailsDialog({
    open,
    notebook,
    roles,
    onClose,
    onSaved,
}: {
    open: boolean;
    notebook: Notebook | null;
    roles: string[];
    onClose: () => void;
    onSaved: (n: Notebook, isNew: boolean) => void;
}) {
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [visible, setVisible] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setTitle(notebook?.title ?? '');
        setDescription(notebook?.description ?? '');
        setVisible(notebook?.visible_roles ?? []);
        setError(null);
    }, [open, notebook]);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
            const saved = notebook
                ? await notebookApi.update(notebook.id, {
                      title,
                      description: description || null,
                      visible_roles: visible.length ? visible : null,
                  })
                : await notebookApi.create({
                      title,
                      description: description || null,
                  });
            onSaved(saved, !notebook);
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent>
                <form onSubmit={submit} className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>
                            {notebook ? 'Notebook details' : 'New notebook'}
                        </DialogTitle>
                        {!notebook && (
                            <DialogDescription>
                                Starts with a read-only SQL example on Minerva’s
                                data. The editor opens next.
                            </DialogDescription>
                        )}
                    </DialogHeader>
                    <div className="grid gap-2">
                        <Label htmlFor="nb-title">Title</Label>
                        <Input
                            id="nb-title"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            maxLength={120}
                            required
                            autoFocus
                        />
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="nb-description">Description</Label>
                        <Textarea
                            id="nb-description"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            maxLength={2000}
                            rows={3}
                        />
                    </div>
                    {notebook && (
                        <fieldset className="grid gap-2">
                            <legend className="mb-1 text-sm font-medium">
                                Who can open the published app
                            </legend>
                            <p className="text-xs text-muted-foreground">
                                None ticked means everyone with notebook access.
                            </p>
                            <div className="flex flex-wrap gap-4">
                                {roles.map((r) => (
                                    <label
                                        key={r}
                                        className="flex items-center gap-2 text-sm capitalize"
                                    >
                                        <Checkbox
                                            checked={visible.includes(r)}
                                            onCheckedChange={(c) =>
                                                setVisible((v) =>
                                                    c
                                                        ? [...v, r]
                                                        : v.filter(
                                                              (x) => x !== r,
                                                          ),
                                                )
                                            }
                                        />
                                        {r}
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                    )}
                    {error && (
                        <Alert variant="destructive">
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onClose}
                        >
                            Cancel
                        </Button>
                        <Button type="submit" disabled={busy || !title.trim()}>
                            {notebook ? 'Save' : 'Create and open'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
