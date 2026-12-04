/** Client for the notebook registry (/notebook-registry). The notebooks themselves run in marimo, behind /marimo/*. */

import { fetchXsrfToken } from '@/lib/csrf';

export interface Notebook {
    id: number;
    slug: string;
    title: string;
    description: string | null;
    published_at: string | null;
    published_by: string | null;
    updated_at: string | null;
    // Editors only:
    created_by?: string | null;
    visible_roles?: string[] | null;
    file_missing?: boolean;
    /** The editor has saved changes since the published snapshot. */
    stale?: boolean;
}

async function request<T>(
    url: string,
    method = 'GET',
    body?: unknown,
): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (method !== 'GET') {
        headers['X-XSRF-TOKEN'] = await fetchXsrfToken();
        headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, {
        method,
        headers,
        credentials: 'include',
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        const first = json.errors
            ? (Object.values(json.errors)[0] as string[])[0]
            : undefined;
        throw new Error(
            first ?? json.message ?? 'The request failed. Try again.',
        );
    }
    return json as T;
}

type One = { data: Notebook };

export const notebookApi = {
    list: () =>
        request<{ data: Notebook[] }>('/notebook-registry').then((r) => r.data),
    create: (fields: { title: string; description?: string | null }) =>
        request<One>('/notebook-registry', 'POST', fields).then((r) => r.data),
    update: (
        id: number,
        fields: Partial<
            Pick<Notebook, 'title' | 'description' | 'visible_roles'>
        >,
    ) =>
        request<One>(`/notebook-registry/${id}`, 'PATCH', fields).then(
            (r) => r.data,
        ),
    publish: (id: number) =>
        request<One>(`/notebook-registry/${id}/publish`, 'POST').then(
            (r) => r.data,
        ),
    unpublish: (id: number) =>
        request<One>(`/notebook-registry/${id}/unpublish`, 'POST').then(
            (r) => r.data,
        ),
    remove: (id: number) => request(`/notebook-registry/${id}`, 'DELETE'),
};

export const fmtWhen = (iso: string | null | undefined) =>
    iso
        ? new Date(iso).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
          })
        : '—';
