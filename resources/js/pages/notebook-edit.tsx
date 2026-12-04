import { NotebookFrame } from '@/components/notebooks/notebook-frame';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import AppLayout from '@/layouts/app-layout';
import { fmtWhen, notebookApi, type Notebook } from '@/lib/notebooks';
import { type BreadcrumbItem } from '@/types';
import { Head, Link } from '@inertiajs/react';
import { PlayIcon, UploadIcon } from 'lucide-react';
import { useState } from 'react';

export default function NotebookEdit({
    enabled,
    notebook: initial,
    frameUrl,
}: {
    enabled: boolean;
    notebook: Notebook;
    frameUrl: string;
}) {
    const [notebook, setNotebook] = useState(initial);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const breadcrumbs: BreadcrumbItem[] = [
        { title: 'Notebooks', href: '/notebooks' },
        { title: notebook.title, href: `/notebooks/${notebook.slug}/edit` },
    ];

    const act = async (action: () => Promise<Notebook>) => {
        setBusy(true);
        setError(null);
        try {
            setNotebook(await action());
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title={`Edit · ${notebook.title}`} />
            <div className="flex min-w-0 flex-1 flex-col gap-(--density-gutter) p-4">
                <PageHeader
                    title={notebook.title}
                    meta={
                        notebook.published_at
                            ? `Published ${fmtWhen(notebook.published_at)}`
                            : 'Draft: only editors can see it'
                    }
                    actions={
                        <div className="flex items-center gap-2">
                            {notebook.stale && (
                                <Badge variant="secondary">
                                    Viewers see an older version
                                </Badge>
                            )}
                            {notebook.published_at && (
                                <>
                                    <Button asChild size="sm" variant="outline">
                                        <Link
                                            href={`/notebooks/${notebook.slug}`}
                                        >
                                            <PlayIcon />
                                            View app
                                        </Link>
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        disabled={busy}
                                        onClick={() =>
                                            act(() =>
                                                notebookApi.unpublish(
                                                    notebook.id,
                                                ),
                                            )
                                        }
                                    >
                                        Unpublish
                                    </Button>
                                </>
                            )}
                            <Button
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                    act(() => notebookApi.publish(notebook.id))
                                }
                            >
                                <UploadIcon />
                                {notebook.published_at
                                    ? 'Publish latest save'
                                    : 'Publish'}
                            </Button>
                        </div>
                    }
                />
                {error && (
                    <Alert variant="destructive">
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                )}
                <NotebookFrame
                    src={frameUrl}
                    title={`marimo editor: ${notebook.title}`}
                    enabled={enabled}
                />
            </div>
        </AppLayout>
    );
}
