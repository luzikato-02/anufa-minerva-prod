<?php

namespace App\Models\Concerns;

use App\Models\Attachment;
use Illuminate\Database\Eloquent\Builder;

/**
 * For models that carry files (e.g. a reed). Register the model in config/attachments.php too,
 * then $model->attachments() lists its files and deleting the model removes them from the bucket.
 */
trait HasAttachments
{
    public static function bootHasAttachments(): void
    {
        static::deleted(function ($model) {
            // Soft-deleted records keep their files until they are force-deleted.
            if (method_exists($model, 'isForceDeleting') && ! $model->isForceDeleting()) {
                return;
            }
            // Delete one by one so each row's "deleted" hook removes its object.
            $model->attachments()->get()->each->delete();
        });
    }

    /** @return Builder<Attachment> */
    public function attachments(): Builder
    {
        return Attachment::query()
            ->where('attachable_type', static::attachmentType())
            ->where('attachable_id', $this->getKey())
            ->latest();
    }

    /** This model's key in config/attachments.php "types". */
    public static function attachmentType(): string
    {
        foreach (config('attachments.types', []) as $type => $definition) {
            if (($definition['model'] ?? null) === static::class) {
                return $type;
            }
        }

        throw new \LogicException(static::class.' uses HasAttachments but is not listed in config/attachments.php.');
    }
}
