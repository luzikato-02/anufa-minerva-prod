<?php

namespace App\Services;

use App\Models\Attachment;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Puts uploaded files on the attachments disk and links them to records. Upload and link are separate so a
 * caller can store the files before it writes its own rows, and throw them away if that write fails.
 */
class AttachmentStore
{
    /**
     * Upload one file to the attachments disk. Returns the attachment's columns minus the record it belongs to.
     *
     * @return array{disk: string, path: string, original_name: string, mime_type: string, size: int}
     */
    public function put(string $folder, UploadedFile $file): array
    {
        $diskName = config('attachments.disk');
        // Name and type come from the file's content, never from the client's filename.
        $mime = $file->getMimeType() ?? 'application/octet-stream';
        $path = Storage::disk($diskName)->putFileAs(
            $folder,
            $file,
            Str::uuid().'.'.($file->extension() ?: 'bin'),
            ['visibility' => 'private', 'ContentType' => $mime],
        );

        return [
            'disk' => $diskName,
            'path' => $path,
            'original_name' => self::cleanName($file->getClientOriginalName()),
            'mime_type' => $mime,
            'size' => (int) $file->getSize(),
        ];
    }

    /**
     * Upload several files. If one fails, the ones already uploaded are removed before the error is rethrown.
     *
     * @param  array<UploadedFile>  $files
     * @return list<array{disk: string, path: string, original_name: string, mime_type: string, size: int}>
     */
    public function putMany(string $folder, array $files): array
    {
        $stored = [];
        try {
            foreach ($files as $file) {
                $stored[] = $this->put($folder, $file);
            }
        } catch (\Throwable $e) {
            $this->discard($stored);
            throw $e;
        }

        return $stored;
    }

    /**
     * Link already uploaded files to one or more records of a type. Several records may share one stored file
     * (a goods receipt photo belongs to every reed in it); the object is removed with the last row that uses it.
     *
     * @param  iterable<int|string>  $recordIds
     * @param  list<array<string, mixed>>  $stored
     * @return list<Attachment>
     */
    public function link(string $type, iterable $recordIds, array $stored, ?int $userId): array
    {
        $created = [];
        foreach ($recordIds as $id) {
            foreach ($stored as $file) {
                $created[] = Attachment::create($file + [
                    'attachable_type' => $type,
                    'attachable_id' => $id,
                    'uploaded_by' => $userId,
                ]);
            }
        }

        return $created;
    }

    /** Remove uploaded files that never got linked to a record. */
    public function discard(array $stored): void
    {
        foreach ($stored as $file) {
            try {
                Storage::disk($file['disk'])->delete($file['path']);
            } catch (\Throwable $e) {
                report($e);
            }
        }
    }

    /** What the API returns for an attachment, including a short-lived signed URL. */
    public static function present(Attachment $a): array
    {
        return [
            'id' => $a->id,
            'original_name' => $a->original_name,
            'mime_type' => $a->mime_type,
            'size' => $a->size,
            'is_image' => $a->isImage(),
            'uploaded_by' => $a->uploader?->only(['id', 'name']),
            'created_at' => $a->created_at,
            'url' => $a->temporaryUrl(),
        ];
    }

    private static function cleanName(string $name): string
    {
        $name = preg_replace('/[\x00-\x1F\x7F]/u', '', basename(str_replace('\\', '/', $name))) ?? '';

        return Str::limit($name !== '' ? $name : 'file', 200, '');
    }
}
