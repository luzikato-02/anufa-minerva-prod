<?php

namespace Tests\Feature;

use App\Models\CreelRecord;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

class CreelRecordSpecsTest extends TestCase
{
    use RefreshDatabase;

    public function test_specs_saves_a_known_creel_type_and_rejects_others(): void
    {
        Permission::findOrCreate('creel.edit', 'web');
        $user = User::factory()->withoutTwoFactor()->create()->givePermissionTo('creel.edit');
        $record = CreelRecord::create(['order_number' => 'PO-1', 'batches' => [], 'raw_batches' => [], 'metadata' => ['gf_width' => 142]]);

        $this->actingAs($user)->patchJson("/creel-records/{$record->id}/specs", ['creel_type' => 1980])->assertOk();
        $this->assertSame(1980, $record->fresh()->metadata['creel_type']);
        $this->assertEquals(142, $record->fresh()->metadata['gf_width']);

        $this->actingAs($user)->patchJson("/creel-records/{$record->id}/specs", ['creel_type' => 1234])->assertUnprocessable();
        $this->assertSame(1980, $record->fresh()->metadata['creel_type']);
    }
}
