<?php

namespace App\Services\Notebooks;

use App\Models\Notebook;
use App\Models\User;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * The notebook files under NOTEBOOKS_ROOT. workspace/<slug>.py is what the marimo editor opens and saves;
 * published/<slug>.py is a frozen copy the app server runs, so viewers never see a half-edited notebook.
 * Every path is built from a slug that matched Notebook::SLUG_PATTERN, never from raw input.
 */
class NotebookWorkspace
{
    public function __construct(private readonly string $root) {}

    public static function fromConfig(): self
    {
        return new self(rtrim((string) config('notebooks.root'), '/'));
    }

    public function workspacePath(string $slug): string
    {
        return $this->root.'/workspace/'.$this->checkedSlug($slug).'.py';
    }

    public function publishedPath(string $slug): string
    {
        return $this->root.'/published/'.$this->checkedSlug($slug).'.py';
    }

    /** sha256 of the workspace file, or null when it is missing. */
    public function workspaceRevision(string $slug): ?string
    {
        $path = $this->workspacePath($slug);

        return is_file($path) ? hash_file('sha256', $path) : null;
    }

    public function create(string $title, ?string $description, User $user): Notebook
    {
        $slug = $this->uniqueSlug($title);
        $this->ensureDirs();
        $path = $this->workspacePath($slug);
        $this->writeAtomically($path, NotebookTemplate::render($title));

        return Notebook::create([
            'slug' => $slug,
            'title' => $title,
            'description' => $description,
            'created_by' => $user->id,
            'updated_by' => $user->id,
        ]);
    }

    /**
     * Registers workspace files that have no row yet (notebooks made from the marimo file browser),
     * so the list shows them. Returns how many were added.
     */
    public function syncFromDisk(?User $user = null): int
    {
        $dir = $this->root.'/workspace';
        if (! is_dir($dir)) {
            return 0;
        }
        $known = Notebook::pluck('slug')->flip();
        $added = 0;
        foreach (glob($dir.'/*.py') ?: [] as $file) {
            $slug = basename($file, '.py');
            if (isset($known[$slug]) || ! preg_match(Notebook::SLUG_PATTERN, $slug)) {
                continue;
            }
            Notebook::create([
                'slug' => $slug,
                'title' => Str::headline($slug),
                'created_by' => $user?->id,
                'updated_by' => $user?->id,
            ]);
            $added++;
        }

        return $added;
    }

    /** Freezes the current workspace file as the published app. */
    public function publish(Notebook $notebook, User $user): Notebook
    {
        $source = $this->workspacePath($notebook->slug);
        if (! is_file($source)) {
            throw new NotebookException('The notebook file is missing, so there is nothing to publish.');
        }
        $this->ensureDirs();
        $code = file_get_contents($source);
        if ($code === false) {
            throw new RuntimeException("Cannot read {$source}.");
        }
        $this->writeAtomically($this->publishedPath($notebook->slug), $code);

        $notebook->forceFill([
            'published_at' => now(),
            'published_by' => $user->id,
            'published_revision' => hash('sha256', $code),
            'updated_by' => $user->id,
        ])->save();

        return $notebook;
    }

    public function unpublish(Notebook $notebook, User $user): Notebook
    {
        @unlink($this->publishedPath($notebook->slug));
        $notebook->forceFill([
            'published_at' => null,
            'published_by' => null,
            'published_revision' => null,
            'updated_by' => $user->id,
        ])->save();

        return $notebook;
    }

    /**
     * Deletes both files, then the row. Files first: a workspace file left behind would be registered again by
     * syncFromDisk. The nightly backup keeps older copies.
     */
    public function delete(Notebook $notebook): void
    {
        foreach ([$this->workspacePath($notebook->slug), $this->publishedPath($notebook->slug)] as $path) {
            if (is_file($path) && ! @unlink($path)) {
                throw new NotebookException('Could not delete the notebook file; check the folder permissions (docs/notebooks.md).');
            }
        }
        $notebook->delete();
    }

    private function uniqueSlug(string $title): string
    {
        $base = Str::limit(Str::slug($title), 56, '') ?: 'notebook';
        $base = trim($base, '-') ?: 'notebook';
        $slug = $base;
        for ($i = 2; Notebook::where('slug', $slug)->exists() || is_file($this->workspacePath($slug)); $i++) {
            $slug = "{$base}-{$i}";
        }

        return $slug;
    }

    private function checkedSlug(string $slug): string
    {
        if (! preg_match(Notebook::SLUG_PATTERN, $slug)) {
            throw new NotebookException('Invalid notebook name.');
        }

        return $slug;
    }

    private function ensureDirs(): void
    {
        foreach (['workspace', 'published'] as $sub) {
            $dir = $this->root.'/'.$sub;
            if (! is_dir($dir) && ! @mkdir($dir, 02770, true) && ! is_dir($dir)) {
                throw new RuntimeException("Cannot create {$dir}.");
            }
        }
    }

    /** Write to a temp file in the same directory, then rename, so marimo never reads a partial file. */
    private function writeAtomically(string $path, string $contents): void
    {
        $tmp = $path.'.'.Str::random(8).'.tmp';
        if (file_put_contents($tmp, $contents) === false) {
            throw new RuntimeException("Cannot write {$path}.");
        }
        @chmod($tmp, 0660);
        if (! rename($tmp, $path)) {
            @unlink($tmp);
            throw new RuntimeException("Cannot write {$path}.");
        }
    }
}
