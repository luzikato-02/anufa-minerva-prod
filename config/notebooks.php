<?php

/*
 * Python notebooks (marimo). The marimo servers run as systemd services beside Laravel (deploy/notebooks/);
 * Caddy proxies /marimo/edit and /marimo/apps to them after asking /internal/notebooks/authz. See docs/notebooks.md.
 */
return [

    /*
     * Holds workspace/ (the files the edit server opens and writes) and published/ (the snapshots the app server runs).
     * On the VPS: /srv/minerva-notebooks/<env>, group-writable by the php-fpm user through the minerva-nb group.
     */
    'root' => env('NOTEBOOKS_ROOT', storage_path('app/notebooks')),

    /* Where Caddy serves the two marimo servers; the pages put these in their iframes. */
    'edit_base' => '/marimo/edit',
    'apps_base' => '/marimo/apps',

    /* Off until the servers and the Caddy routes exist on this host; the pages then explain instead of showing a broken frame. */
    'enabled' => (bool) env('NOTEBOOKS_ENABLED', false),

    /* Nightly tarball of workspace/ and published/ on the backup disk. */
    'backup_dir' => 'backups/notebooks',

];
