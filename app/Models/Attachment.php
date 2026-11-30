<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Facades\Storage;
use Spatie\Activitylog\LogOptions;
use Spatie\Activitylog\Traits\LogsActivity;

/**
 * A file attached to a record. attachable_type holds the short type key from config/attachments.php
 * (e.g. "reed"), not a class name, so the URL and the database only ever name whitelisted types.
 */
class Attachment extends Model
{
    use LogsActivity;

    protected $fillable = ['attachable_type', 'attachable_id', 'disk', 'path', 'original_name', 'mime_type', 'size', 'uploaded_by'];

    protected $hidden = ['disk', 'path'];

    protected $casts = [
        'size' => 'integer',
    ];

    protected static function booted(): void
    {
        // Remove the stored object with the last row that uses it (one goods-receipt photo is linked to every
        // reed in the receipt). A failure is logged by the disk ("report" => true) rather than blocking the
        // delete, so a missing object never strands a row.
        static::deleted(function (self $attachment) {
            if (static::where('disk', $attachment->disk)->where('path', $attachment->path)->exists()) {
                return;
            }
            try {
                Storage::disk($attachment->disk)->delete($attachment->path);
            } catch (\Throwable $e) {
                report($e);
            }
        });
    }

    public function uploader(): BelongsTo
    {
        return $this->belongsTo(User::class, 'uploaded_by');
    }

    public function isImage(): bool
    {
        return str_starts_with($this->mime_type, 'image/');
    }

    /** A short-lived signed URL to the object. Images open inline; everything else downloads. */
    public function temporaryUrl(): string
    {
        $disk = Storage::disk($this->disk);
        $expires = now()->addMinutes((int) config('attachments.url_ttl_minutes', 5));
        $disposition = ($this->isImage() ? 'inline' : 'attachment').'; filename="'.addcslashes($this->original_name, '"\\').'"';

        // The "local" disk ("serve" => true) also signs URLs, so local development works without a bucket.
        return $disk->temporaryUrl($this->path, $expires, [
            'ResponseContentType' => $this->mime_type,
            'ResponseContentDisposition' => $disposition,
        ]);
    }

    public function getActivitylogOptions(): LogOptions
    {
        return LogOptions::defaults()
            ->logOnly(['attachable_type', 'attachable_id', 'original_name', 'size'])
            ->dontSubmitEmptyLogs();
    }
}
