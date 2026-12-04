<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;

/**
 * Tars NOTEBOOKS_ROOT (workspace/ and published/) and uploads it to object storage under backups/notebooks/,
 * then removes tarballs older than BACKUP_KEEP_DAYS (the newest is always kept).
 *
 * Restore: tar -xzf notebooks-YYYYmmdd-HHiiss.tar.gz -C <NOTEBOOKS_ROOT>
 */
class BackupNotebooks extends Command
{
    protected $signature = 'notebooks:backup {--keep-days= : Delete tarballs older than this many days (default BACKUP_KEEP_DAYS)}';

    protected $description = 'Archive the marimo notebook files and upload them to object storage';

    public function handle(): int
    {
        $root = rtrim((string) config('notebooks.root'), '/');
        $parts = array_values(array_filter(['workspace', 'published'], fn ($d) => is_dir("{$root}/{$d}")));
        if ($parts === []) {
            $this->info("No notebooks under {$root}; nothing to back up.");

            return self::SUCCESS;
        }

        $diskName = config('backup.disk', 'neo');
        $dir = config('notebooks.backup_dir', 'backups/notebooks');
        $name = 'notebooks-'.now()->format('Ymd-His').'.tar.gz';
        $tmp = tempnam(sys_get_temp_dir(), 'minerva-notebooks-');

        try {
            $result = Process::timeout(600)->run(['tar', '--exclude=*.tmp', '--exclude=__marimo__', '-czf', $tmp, '-C', $root, ...$parts]);
            if ($result->failed()) {
                $this->error('tar failed: '.trim($result->errorOutput()));
                Log::error('Notebook backup failed', ['error' => $result->errorOutput()]);

                return self::FAILURE;
            }

            $size = filesize($tmp);
            $stream = fopen($tmp, 'r');
            try {
                Storage::disk($diskName)->writeStream("{$dir}/{$name}", $stream, ['visibility' => 'private']);
            } finally {
                if (is_resource($stream)) {
                    fclose($stream);
                }
            }
        } finally {
            @unlink($tmp);
        }

        $this->info(sprintf('Uploaded %s (%.1f KB) to the "%s" disk.', $name, $size / 1024, $diskName));
        Log::info('Notebook backup uploaded', ['file' => $name, 'bytes' => $size, 'disk' => $diskName]);

        $this->prune($diskName, $dir);

        return self::SUCCESS;
    }

    private function prune(string $diskName, string $dir): void
    {
        $keepDays = (int) ($this->option('keep-days') ?? config('backup.keep_days', 30));
        if ($keepDays < 1) {
            return;
        }
        $disk = Storage::disk($diskName);
        $cutoff = now()->subDays($keepDays);
        $pattern = '/notebooks-(\d{8}-\d{6})\.tar\.gz$/';
        $old = collect($disk->files($dir))
            ->filter(fn (string $p) => preg_match($pattern, $p))
            ->sort()->values()->slice(0, -1)
            ->filter(function (string $p) use ($cutoff, $pattern) {
                preg_match($pattern, $p, $m);

                return Carbon::createFromFormat('Ymd-His', $m[1])->lt($cutoff);
            })->values();
        if ($old->isNotEmpty()) {
            $disk->delete($old->all());
            $this->line("Removed {$old->count()} tarball(s) older than {$keepDays} days.");
        }
    }
}
