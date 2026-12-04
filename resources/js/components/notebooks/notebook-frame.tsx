import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { TerminalSquareIcon } from 'lucide-react';

/**
 * The marimo server in a same-origin iframe. Caddy only serves /marimo/* after Minerva's authz check, and allows
 * framing from this origin only. When the servers are not set up on this host, explains that instead.
 */
export function NotebookFrame({
    src,
    title,
    enabled,
}: {
    src: string;
    title: string;
    enabled: boolean;
}) {
    if (!enabled) {
        return (
            <Alert>
                <TerminalSquareIcon />
                <AlertTitle>
                    Notebooks are not running on this server
                </AlertTitle>
                <AlertDescription>
                    The marimo services have not been set up here yet. An
                    administrator turns them on with NOTEBOOKS_ENABLED once
                    deploy/notebooks/install.sh has run (see docs/notebooks.md).
                </AlertDescription>
            </Alert>
        );
    }

    return (
        <iframe
            src={src}
            title={title}
            className="min-h-[calc(100svh-8rem)] w-full flex-1 rounded-lg border bg-background"
            // Same origin, so marimo can use its cookies and websocket; no top navigation or popups.
            sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals"
        />
    );
}
