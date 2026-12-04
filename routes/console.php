<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('ai:models', function (App\Ai\Llm\LlmClient $llm) {
    foreach ($llm->models() as $id) {
        $this->line($id);
    }
})->purpose('List the model ids the data chat provider (AI_BASE_URL / AI_API_KEY) accepts');

// Nightly database dump to object storage. Needs the scheduler cron on the server:
// * * * * * cd /home/anufaroot/deploy/minerva-prod && php artisan schedule:run >> /dev/null 2>&1
Schedule::command('backup:database')
    ->timezone('Asia/Jakarta')
    ->dailyAt('02:00')
    ->withoutOverlapping()
    ->environments(['production']);

// Nightly tarball of the marimo notebook files (NOTEBOOKS_ROOT) to object storage.
Schedule::command('notebooks:backup')
    ->timezone('Asia/Jakarta')
    ->dailyAt('02:15')
    ->withoutOverlapping()
    ->environments(['production']);
