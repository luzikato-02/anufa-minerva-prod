<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

class RolesAndPermissionsSeeder extends Seeder
{
    /**
     * Seed roles and permissions.
     */
    public function run(): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();

        $permissions = [
            'tension-records.view',
            'tension-records.create',
            'tension-records.edit',
            'tension-records.delete',
            'stock-take.view',
            'stock-take.create',
            'stock-take.edit',
            'stock-take.delete',
            'finish-earlier.view',
            'finish-earlier.create',
            'finish-earlier.edit',
            'finish-earlier.delete',
            'creel.view',
            'creel.create',
            'creel.edit',
            'creel.delete',
            'machine-maintenance.view',
            'machine-maintenance.manage',
            'torque-checks.view',
            'torque-checks.create',
            'torque-checks.edit',
            'torque-checks.delete',
            'creel-types.view',
            'creel-types.manage',
            'users.view',
            'users.manage',
            'roles.manage',
            'activity-log.view',
            'ai-chat.use',
            'reeds.view',
            'reeds.operate',
            'reeds.manage',
            'notebooks.view',
            'notebooks.edit',
        ];

        foreach ($permissions as $permission) {
            Permission::firstOrCreate(['name' => $permission, 'guard_name' => 'web']);
        }

        $rolePermissions = [
            'admin' => $permissions,
            'engineer' => [
                'tension-records.view',
                'tension-records.create',
                'tension-records.edit',
                'tension-records.delete',
                'stock-take.view',
                'stock-take.create',
                'stock-take.edit',
                'stock-take.delete',
                'finish-earlier.view',
                'finish-earlier.create',
                'finish-earlier.edit',
                'finish-earlier.delete',
                'creel.view',
                'creel.create',
                'creel.edit',
                'creel.delete',
                'machine-maintenance.view',
                'machine-maintenance.manage',
                'torque-checks.view',
                'torque-checks.create',
                'torque-checks.edit',
                'torque-checks.delete',
                'creel-types.view',
                'creel-types.manage',
                'activity-log.view',
                'ai-chat.use',
                'reeds.view',
                'reeds.operate',
                'reeds.manage',
                'notebooks.view',
            ],
            'analyst' => [
                'tension-records.view',
                'stock-take.view',
                'finish-earlier.view',
                'creel.view',
                'machine-maintenance.view',
                'torque-checks.view',
                'creel-types.view',
                'activity-log.view',
                'ai-chat.use',
                'reeds.view',
                'notebooks.view',
            ],
            'operator' => [
                'tension-records.view',
                'tension-records.create',
                'tension-records.edit',
                'stock-take.view',
                'stock-take.create',
                'stock-take.edit',
                'finish-earlier.view',
                'finish-earlier.create',
                'finish-earlier.edit',
                'creel.view',
                'creel.create',
                'machine-maintenance.view',
                'torque-checks.view',
                'torque-checks.create',
                'torque-checks.edit',
                'creel-types.view',
                'reeds.view',
                'reeds.operate',
                'notebooks.view',
            ],
        ];

        foreach ($rolePermissions as $role => $rolePerms) {
            Role::firstOrCreate(['name' => $role, 'guard_name' => 'web'])
                ->syncPermissions($rolePerms);
        }
    }
}
