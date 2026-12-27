<?php

namespace Tests\Feature;

use Illuminate\Process\PendingProcess;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class BackupDatabaseTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        config([
            'backup.disk' => 'neo',
            'backup.keep_days' => 30,
            'database.default' => 'pgsql',
            'database.connections.pgsql' => [
                'driver' => 'pgsql', 'host' => '127.0.0.1', 'port' => 5432,
                'database' => 'minerva', 'username' => 'minerva', 'password' => 'secret',
            ],
        ]);
        Storage::fake('neo');
    }

    /** Fakes pg_dump by writing to the --file it was given. */
    private function fakePgDump(): void
    {
        Process::fake(function (PendingProcess $process) {
            $file = collect($process->command)->first(fn ($arg) => str_starts_with($arg, '--file='));
            file_put_contents(substr($file, 7), 'PGDMP fake dump');

            return Process::result();
        });
    }

    public function test_it_dumps_with_pg_dump_and_uploads_to_the_bucket(): void
    {
        $this->fakePgDump();

        $this->artisan('backup:database')->assertSuccessful();

        Process::assertRan(fn (PendingProcess $p) => $p->command[0] === 'pg_dump'
            && in_array('--format=custom', $p->command, true)
            && end($p->command) === 'minerva'
            && ! in_array('secret', $p->command, true));

        $files = Storage::disk('neo')->files('backups/database');
        $this->assertCount(1, $files);
        $this->assertMatchesRegularExpression('/minerva-\d{8}-\d{6}\.dump$/', $files[0]);
        $this->assertSame('PGDMP fake dump', Storage::disk('neo')->get($files[0]));
    }

    public function test_old_dumps_are_pruned_but_recent_ones_kept(): void
    {
        $disk = Storage::disk('neo');
        $old = 'backups/database/minerva-'.now()->subDays(40)->format('Ymd-His').'.dump';
        $recent = 'backups/database/minerva-'.now()->subDays(5)->format('Ymd-His').'.dump';
        $disk->put($old, 'x');
        $disk->put($recent, 'x');
        $this->fakePgDump();

        $this->artisan('backup:database')->assertSuccessful();

        $disk->assertMissing($old);
        $disk->assertExists($recent);
        $this->assertCount(2, $disk->files('backups/database'));
    }

    public function test_a_failed_dump_uploads_nothing(): void
    {
        Process::fake(fn () => Process::result(errorOutput: 'connection refused', exitCode: 1));

        $this->artisan('backup:database')->assertFailed();

        $this->assertSame([], Storage::disk('neo')->files('backups/database'));
    }
}
