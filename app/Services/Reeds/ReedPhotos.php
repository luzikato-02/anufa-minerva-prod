<?php

namespace App\Services\Reeds;

use App\Models\Attachment;
use App\Models\ReedMovement;
use App\Services\AttachmentStore;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Photos taken at a step in a reed's life (received, mounted, returned, inspected), stored as attachments of
 * the movement that step wrote. They come in the same request as the move, as photos[].
 */
class ReedPhotos
{
    public const TYPE = 'reed-movement';

    public const MAX = 6;

    /** Validation rules for the optional photos[] on a move. */
    public static function rules(): array
    {
        return [
            'photos' => 'nullable|array|max:'.self::MAX,
            'photos.*' => 'required|file|mimes:jpg,jpeg,png,webp|max:'.config('attachments.max_kb'),
        ];
    }

    /**
     * Run a move and link the request's photos to the movement(s) it wrote. The photos are uploaded first, so a
     * storage failure stops the move instead of recording it without them; if the move is refused, the uploads
     * are removed again. A retried request (same client_uuid) keeps the photos of its first attempt.
     *
     * @template T
     *
     * @param  callable(): T  $move
     * @return T
     */
    public static function record(Request $request, ReedLifecycle $lifecycle, callable $move): mixed
    {
        $files = $request->file('photos', []);
        if (! $files) {
            return $move();
        }

        $store = new AttachmentStore;
        $stored = $store->putMany('attachments/'.self::TYPE.'/'.now()->format('Y/m'), $files);

        try {
            $result = $move();
            $ids = collect($lifecycle->movements())->pluck('id');
            $alreadyLinked = Attachment::where('attachable_type', self::TYPE)->whereIn('attachable_id', $ids)->exists();
            if ($ids->isEmpty() || $alreadyLinked) {
                $store->discard($stored);

                return $result;
            }
            DB::transaction(fn () => $store->link(self::TYPE, $ids, $stored, $request->user()?->id));
        } catch (\Throwable $e) {
            $store->discard($stored);
            throw $e;
        }

        return $result;
    }

    /**
     * The photos of each movement, keyed by movement id, each with a short-lived signed URL.
     *
     * @param  Collection<int, ReedMovement>  $movements
     * @return Collection<int, list<array<string, mixed>>>
     */
    public static function forMovements(Collection $movements): Collection
    {
        if ($movements->isEmpty()) {
            return collect();
        }

        return Attachment::query()
            ->with('uploader:id,name')
            ->where('attachable_type', self::TYPE)
            ->whereIn('attachable_id', $movements->pluck('id'))
            ->orderBy('id')
            ->get()
            ->groupBy('attachable_id')
            ->map(fn (Collection $group) => $group->map(fn (Attachment $a) => AttachmentStore::present($a))->values()->all());
    }
}
