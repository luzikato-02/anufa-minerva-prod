<?php

namespace App\Http\Controllers;

use App\Models\Attachment;
use App\Services\AttachmentStore;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

/**
 * Upload, list, open and delete files attached to records. The record types and the permission each
 * action needs come from config/attachments.php; the bucket stays private and files are only reached
 * through signed URLs that expire after a few minutes.
 */
class AttachmentController extends Controller
{
    public function index(Request $request, string $type, string $id): JsonResponse
    {
        $this->authorizeType($request, $type, 'view');
        $record = $this->record($type, $id);

        $attachments = Attachment::query()
            ->with('uploader:id,name')
            ->where('attachable_type', $type)
            ->where('attachable_id', $record->getKey())
            ->latest()
            ->get();

        return response()->json(['data' => $attachments->map(fn (Attachment $a) => $this->present($a))]);
    }

    public function store(Request $request, string $type, string $id): JsonResponse
    {
        $this->authorizeType($request, $type, 'edit');
        $record = $this->record($type, $id);

        $request->validate([
            'files' => ['required', 'array', 'max:10'],
            'files.*' => ['required', 'file', 'mimes:'.implode(',', config('attachments.mimes')), 'max:'.config('attachments.max_kb')],
        ]);

        $store = new AttachmentStore;
        $stored = $store->putMany("attachments/{$type}/{$record->getKey()}", $request->file('files'));
        $created = array_map(
            fn (Attachment $a) => $a->load('uploader:id,name'),
            $store->link($type, [$record->getKey()], $stored, $request->user()->id),
        );

        return response()->json(['data' => array_map(fn (Attachment $a) => $this->present($a), $created)], 201);
    }

    /** A stable link that always redirects to a fresh signed URL. */
    public function show(Request $request, Attachment $attachment): RedirectResponse
    {
        $this->authorizeType($request, $attachment->attachable_type, 'view');

        return redirect()->away($attachment->temporaryUrl());
    }

    public function destroy(Request $request, Attachment $attachment): JsonResponse
    {
        $this->authorizeType($request, $attachment->attachable_type, 'edit');
        $attachment->delete();

        return response()->json(['message' => 'Attachment deleted']);
    }

    /** 404 for a type that is not configured, 403 when the user lacks the type's permission. */
    private function authorizeType(Request $request, string $type, string $ability): void
    {
        $definition = config("attachments.types.{$type}");
        abort_unless(is_array($definition), 404);
        abort_unless($request->user()->can($definition[$ability]), 403);
    }

    private function record(string $type, string $id): Model
    {
        $class = config("attachments.types.{$type}.model");

        return $class::query()->findOrFail($id);
    }

    private function present(Attachment $a): array
    {
        return AttachmentStore::present($a);
    }
}
