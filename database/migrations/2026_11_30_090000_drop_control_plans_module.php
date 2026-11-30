<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

/**
 * The control plan module was removed. Drops its tables, its control-plans.* permissions, the qa-reviewer and
 * approver roles when they are left with no permissions, and the uploaded sheet logo. One-way: the data is not
 * restored by rolling back.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::dropIfExists('control_plan_signatures');
        Schema::dropIfExists('control_plan_comments');
        Schema::dropIfExists('control_plan_revisions');
        Schema::dropIfExists('control_plans');
        Schema::dropIfExists('control_plan_references');
        Schema::dropIfExists('control_plan_settings');

        Permission::where('name', 'like', 'control-plans.%')->where('guard_name', 'web')->get()->each->delete();
        Role::whereIn('name', ['qa-reviewer', 'approver'])->where('guard_name', 'web')->doesntHave('permissions')->get()->each->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();

        Storage::disk('local')->deleteDirectory('control-plans');
    }

    public function down(): void
    {
        // Nothing to restore: the module's code is gone.
    }
};
