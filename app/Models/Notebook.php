<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Spatie\Activitylog\LogOptions;
use Spatie\Activitylog\Traits\LogsActivity;

/** A marimo notebook; the code is in NOTEBOOKS_ROOT/workspace/<slug>.py (see App\Services\Notebooks\NotebookWorkspace). */
class Notebook extends Model
{
    use LogsActivity;

    public const SLUG_PATTERN = '/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/';

    protected $fillable = ['slug', 'title', 'description', 'created_by', 'updated_by', 'visible_roles'];

    protected $casts = [
        'published_at' => 'datetime',
        'visible_roles' => 'array',
    ];

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function publisher(): BelongsTo
    {
        return $this->belongsTo(User::class, 'published_by');
    }

    public function isPublished(): bool
    {
        return $this->published_at !== null;
    }

    /** Whether this user may open the published app (they also need notebooks.view). */
    public function visibleTo(User $user): bool
    {
        if (! $this->isPublished()) {
            return false;
        }
        if (empty($this->visible_roles) || $user->can('notebooks.edit')) {
            return true;
        }

        return $user->hasAnyRole($this->visible_roles);
    }

    public function getActivitylogOptions(): LogOptions
    {
        return LogOptions::defaults()
            ->useLogName('notebooks')
            ->logOnly(['slug', 'title', 'description', 'published_at', 'published_revision', 'visible_roles'])
            ->logOnlyDirty()
            ->dontSubmitEmptyLogs();
    }
}
