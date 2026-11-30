<?php

return [

    /*
    | Where uploaded attachments are stored. "neo" is the Biznet Gio bucket (config/filesystems.php);
    | tests and local development can point this at "local".
    */
    'disk' => env('ATTACHMENTS_DISK', 'neo'),

    /* Largest upload accepted, in kilobytes. */
    'max_kb' => (int) env('ATTACHMENTS_MAX_KB', 10240),

    /* File extensions accepted (checked against the file's real content, not its name). */
    'mimes' => ['jpg', 'jpeg', 'png', 'webp', 'pdf'],

    /* Minutes a signed download link stays valid. */
    'url_ttl_minutes' => 5,

    /*
    | Which records can carry attachments. The key is the {type} in the URL (lowercase letters, digits
    | and dashes; not "file", which the download route uses). A type that is not listed here cannot be uploaded to or read, so nothing can be attached to an arbitrary model.
    |
    | 'reed' => [
    |     'model' => App\Models\Reed::class,
    |     'view' => 'reeds.view',     // needed to list and download
    |     'edit' => 'reeds.manage',   // needed to upload and delete
    | ],
    */
    'types' => [
        // Photos taken at a step in a reed's life: received, mounted on a loom, returned, inspected. They are
        // uploaded with the move itself (ReedActionController / ReedController@receive). Adding or removing
        // one afterwards needs reeds.manage, since the history is otherwise insert-only.
        'reed-movement' => [
            'model' => App\Models\ReedMovement::class,
            'view' => 'reeds.view',
            'edit' => 'reeds.manage',
        ],
    ],

];
