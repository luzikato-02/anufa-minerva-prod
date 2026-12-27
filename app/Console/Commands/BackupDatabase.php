<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;

/**
 * Dumps the PostgreSQL database with pg_dump (custom format, already compressed) and uploads it to
 * object storage under backups/database/, then removes dumps older than BACKUP_KEEP_DAYS.
 *
 * Restore: pg_restore --clean --if-exists --no-owner -d <database> minerva-YYYYmmdd-HHiiss.dump
 */
class BackupDatabase extends Command
{
    protected $signature = 'backup:database {--keep-days= : Delete dumps older than this many days (default BACKUP_KEEP_DAYS)}';

    protected $description = 'Dump the database and upload it to object storage';

    private const DIR = 'backups/database';

    public function handle(): int
    {
        $connection = config('database.default');
        $db = config("database.connections.{$connection}");

        if (($db['driver'] ?? null) !== 'pgsql') {
            $this->error("backup:database supports PostgreSQL only (connection \"{$connection}\" is {$db['driver']}).");

            return self::FAILURE;
        }

        $diskName = config('backup.disk', 'neo');
        $name = 'minerva-'.now()->format('Ymd-His').'.dump';
        $tmp = tempnam(sys_get_temp_dir(), 'minerva-backup-');

        try {
            // Arguments are passed as an array (no shell); the password goes in the environment, not argv.
            $result = Process::timeout(1800)
                ->env(['PGPASSWORD' => (string) ($db['password'] ?? '')])
                ->run([
                    'pg_dump',
                    '--format=custom',
                    '--no-owner',
                    '--no-privileges',
                    '--host='.$db['host'],
                    '--port='.$db['port'],
                    '--username='.$db['username'],
                    '--file='.$tmp,
                    $db['database'],
                ]);

            if ($result->failed()) {
                $this->error('pg_dump failed: '.trim($result->errorOutput()));
                Log::error('Database backup failed', ['error' => $result->errorOutput()]);

                return self::FAILURE;
            }

            $size = filesize($tmp);
            if (! $size) {
                $this->error('pg_dump produced an empty file.');

                return self::FAILURE;
            }

            $stream = fopen($tmp, 'r');
            try {
                Storage::disk($diskName)->writeStream(self::DIR.'/'.$name, $stream, ['visibility' => 'private']);
            } finally {
                if (is_resource($stream)) {
                    fclose($stream);
                }
            }
        } finally {
            @unlink($tmp);
        }

        $this->info(sprintf('Uploaded %s (%.1f MB) to the "%s" disk.', $name, $size / 1048576, $diskName));
        Log::info('Database backup uploaded', ['file' => $name, 'bytes' => $size, 'disk' => $diskName]);

        $this->prune($diskName);

        return self::SUCCESS;
    }

    /** Deletes dumps older than the retention window, but never the newest one. */
    private function prune(string $diskName): void
    {
        $keepDays = (int) ($this->option('keep-days') ?? config('backup.keep_days', 30));
        if ($keepDays < 1) {
            return;
        }

        $disk = Storage::disk($diskName);
        $cutoff = now()->subDays($keepDays);
        $dumps = collect($disk->files(self::DIR))
            ->filter(fn (string $path) => preg_match('/minerva-(\d{8}-\d{6})\.dump$/', $path))
            ->sort()
            ->values();

        $deleted = $dumps->slice(0, -1)->filter(function (string $path) use ($cutoff) {
            preg_match('/minerva-(\d{8}-\d{6})\.dump$/', $path, $m);

            return Carbon::createFromFormat('Ymd-His', $m[1])->lt($cutoff);
        })->values();

        if ($deleted->isNotEmpty()) {
            $disk->delete($deleted->all());
            $this->line("Removed {$deleted->count()} dump(s) older than {$keepDays} days.");
        }
    }
}
