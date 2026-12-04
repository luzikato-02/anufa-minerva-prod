<?php

use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

/**
 * notebooks.edit: write and run Python in the marimo editor (arbitrary code, so admins only).
 * notebooks.view: open published notebooks as read-only apps.
 * Deploys do not run the seeders, so the permissions are created and handed out here.
 */
return new class extends Migration
{
    private const GRANTS = [
        'admin' => ['notebooks.view', 'notebooks.edit'],
        'engineer' => ['notebooks.view'],
        'analyst' => ['notebooks.view'],
        'operator' => ['notebooks.view'],
    ];

    public function up(): void
    {
        foreach (['notebooks.view', 'notebooks.edit'] as $name) {
            Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']);
        }
        foreach (self::GRANTS as $role => $permissions) {
            Role::where('name', $role)->where('guard_name', 'web')->first()?->givePermissionTo($permissions);
        }
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        Permission::whereIn('name', ['notebooks.view', 'notebooks.edit'])->where('guard_name', 'web')->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
};
