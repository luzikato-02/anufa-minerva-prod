import { type ReactNode } from 'react';

// Small controls shared by the creel viewer page and its cord projection panel.

/** Segmented control; `active` decides which items look pressed. */
export function Segmented<T extends string>({ items, active, onPick, label, size = 'sm' }: {
    items: { value: T; label: ReactNode; title?: string }[];
    active: (v: T) => boolean;
    onPick: (v: T) => void;
    label: string;
    size?: 'sm' | 'md';
}) {
    return (
        <div className="flex gap-0.5 rounded-md bg-muted p-0.5" role="group" aria-label={label}>
            {items.map((it) => (
                <button
                    key={it.value}
                    type="button"
                    title={it.title}
                    aria-pressed={active(it.value)}
                    onClick={() => onPick(it.value)}
                    className={`flex items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors ${size === 'md' ? 'h-7' : 'h-6'} ${
                        active(it.value) ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                    {it.label}
                </button>
            ))}
        </div>
    );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="flex items-center gap-1.5 text-xs text-muted-foreground">{label}{children}</label>;
}

