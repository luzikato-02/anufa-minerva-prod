import { NotebookFrame } from '@/components/notebooks/notebook-frame';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import AppLayout from '@/layouts/app-layout';
import { fmtWhen, type Notebook } from '@/lib/notebooks';
import { usePermissions } from '@/lib/permissions';
import { type BreadcrumbItem } from '@/types';
import { Head, Link } from '@inertiajs/react';

export default function NotebookApp({
    enabled,
    notebook,
    frameUrl,
}: {
    enabled: boolean;
    notebook: Notebook;
    frameUrl: string;
}) {
    const { can } = usePermissions();
    const breadcrumbs: BreadcrumbItem[] = [
        { title: 'Notebooks', href: '/notebooks' },
        { title: notebook.title, href: `/notebooks/${notebook.slug}` },
    ];

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title={notebook.title} />
            <div className="flex min-w-0 flex-1 flex-col gap-(--density-gutter) p-4">
                <PageHeader
                    title={notebook.title}
                    meta={`Published ${fmtWhen(notebook.published_at)}${notebook.published_by ? ` by ${notebook.published_by}` : ''}`}
                    actions={
                        can('notebooks.edit') && (
                            <Button asChild size="sm" variant="outline">
                                <Link href={`/notebooks/${notebook.slug}/edit`}>
                                    Edit code
                                </Link>
                            </Button>
                        )
                    }
                />
                {notebook.description && (
                    <p className="max-w-prose text-sm text-muted-foreground">
                        {notebook.description}
                    </p>
                )}
                <NotebookFrame
                    src={frameUrl}
                    title={notebook.title}
                    enabled={enabled}
                />
            </div>
        </AppLayout>
    );
}
