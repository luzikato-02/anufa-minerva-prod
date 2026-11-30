import { Button } from '@/components/ui/button';
import { MAX_PHOTOS, type ReedPhoto } from '@/lib/reeds';
import { CameraIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** Longest edge, in pixels, a photo is scaled down to before upload. Enough to see a bent dent. */
const MAX_EDGE = 1600;

/**
 * A phone photo scaled down and re-encoded as JPEG, so a 6 MB camera shot uploads as a few hundred KB over
 * the mill's Wi-Fi. Falls back to the original when the browser can't decode it or it is already smaller.
 */
async function shrink(file: File): Promise<File> {
    try {
        const bitmap = await createImageBitmap(file, {
            imageOrientation: 'from-image',
        });
        const scale = Math.min(
            1,
            MAX_EDGE / Math.max(bitmap.width, bitmap.height),
        );
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas
            .getContext('2d')
            ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.82),
        );
        if (!blob || blob.size >= file.size) return file;
        const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
        return new File([blob], name, { type: 'image/jpeg' });
    } catch {
        return file;
    }
}

/** Pick or take up to MAX_PHOTOS photos, with thumbnails and a remove button on each. */
export function ReedPhotoPicker({
    photos,
    onChange,
    disabled,
    label = 'Photos (optional)',
}: {
    photos: File[];
    onChange: (photos: File[]) => void;
    disabled?: boolean;
    label?: string;
}) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [previews, setPreviews] = useState<string[]>([]);

    useEffect(() => {
        const urls = photos.map((p) => URL.createObjectURL(p));
        setPreviews(urls);
        return () => urls.forEach((u) => URL.revokeObjectURL(u));
    }, [photos]);

    const add = async (list: FileList | null) => {
        if (!list?.length) return;
        setBusy(true);
        const picked = Array.from(list)
            .filter((f) => f.type.startsWith('image/'))
            .slice(0, MAX_PHOTOS - photos.length);
        const shrunk = await Promise.all(picked.map(shrink));
        onChange([...photos, ...shrunk]);
        setBusy(false);
        if (input.current) input.current.value = '';
    };

    const full = photos.length >= MAX_PHOTOS;

    return (
        <div className="space-y-1.5">
            <span className="text-xs font-medium">{label}</span>
            <div className="flex flex-wrap gap-2">
                {previews.map((src, i) => (
                    <div key={src} className="relative size-16">
                        <img
                            src={src}
                            alt={`Photo ${i + 1}`}
                            className="size-16 rounded-md border object-cover"
                        />
                        <button
                            type="button"
                            disabled={disabled}
                            onClick={() =>
                                onChange(photos.filter((_, j) => j !== i))
                            }
                            aria-label={`Remove photo ${i + 1}`}
                            className="absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-full border bg-background shadow-sm hover:bg-muted"
                        >
                            <XIcon className="size-3.5" />
                        </button>
                    </div>
                ))}
                {!full && (
                    <Button
                        type="button"
                        variant="outline"
                        className="size-16 flex-col gap-0.5 text-xs"
                        disabled={disabled || busy}
                        onClick={() => input.current?.click()}
                    >
                        <CameraIcon className="size-4" />
                        {busy ? '…' : 'Add'}
                    </Button>
                )}
            </div>
            <input
                ref={input}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                hidden
                onChange={(e) => add(e.target.files)}
            />
            <p className="text-xs text-muted-foreground">
                Up to {MAX_PHOTOS}. On a phone, Add opens the camera or the
                gallery.
            </p>
        </div>
    );
}

/**
 * Thumbnails of a history entry's photos. Each goes through /attachments/file/{id}, which redirects to a
 * fresh signed URL, so the links keep working however long the sheet stays open.
 */
export function ReedPhotoStrip({ photos }: { photos: ReedPhoto[] }) {
    if (!photos.length) return null;
    return (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
            {photos.map((p) => {
                const href = `/attachments/file/${p.id}`;
                return (
                    <a
                        key={p.id}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        title={p.original_name}
                        className="rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                        <img
                            src={href}
                            alt={p.original_name}
                            loading="lazy"
                            className="size-14 rounded-md border object-cover"
                        />
                    </a>
                );
            })}
        </div>
    );
}
