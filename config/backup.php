<?php

return [

    /* Disk that receives the nightly database dump (see php artisan backup:database). */
    'disk' => env('BACKUP_DISK', 'neo'),

    /* Dumps older than this are deleted after each successful backup (the newest is always kept). */
    'keep_days' => (int) env('BACKUP_KEEP_DAYS', 30),

];
