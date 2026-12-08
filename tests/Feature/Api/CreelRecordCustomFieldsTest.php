<?php

namespace Tests\Feature\Api;

use App\Models\CreelRecord;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

class CreelRecordCustomFieldsTest extends TestCase
{
    use RefreshDatabase;

    private function editor(): User
    {
        Permission::findOrCreate('creel.edit', 'web');

        return User::factory()->withoutTwoFactor()->create()->givePermissionTo('creel.edit');
    }

    private function record(): CreelRecord
    {
        return CreelRecord::create([
            'order_number' => 'PO-1',
            'raw_batches'  => [['batch' => 'B1', 'count' => 10, 'net_weight' => 5]],
            'batches'      => [['batch' => 'B1', 'positions' => []]],
        ]);
    }

    private function raw(array $custom): array
    {
        return ['raw_batches' => [['batch' => 'B1', 'count' => 10, 'net_weight' => 5, 'custom' => $custom]]];
    }

    public function test_custom_fields_are_stored_on_the_batch(): void
    {
        $record = $this->record();

        $this->actingAs($this->editor())
            ->patchJson("/creel-records/{$record->id}/raw", $this->raw(['Machine No.' => '12', 'Production Date' => '2026-12-01']))
            ->assertOk();

        $this->assertSame(
            ['Machine No.' => '12', 'Production Date' => '2026-12-01'],
            $record->fresh()->raw_batches[0]['custom'],
        );
    }

    public function test_bad_custom_fields_are_rejected(): void
    {
        $record = $this->record();
        $u = $this->editor();

        $this->actingAs($u)->patchJson("/creel-records/{$record->id}/raw", $this->raw([str_repeat('x', 51) => '1']))
            ->assertUnprocessable();

        $tooMany = [];
        for ($i = 1; $i <= 21; $i++) {
            $tooMany["F{$i}"] = 'v';
        }
        $this->actingAs($u)->patchJson("/creel-records/{$record->id}/raw", $this->raw($tooMany))
            ->assertUnprocessable();

        $this->actingAs($u)->patchJson("/creel-records/{$record->id}/raw", $this->raw(['Note' => str_repeat('x', 256)]))
            ->assertUnprocessable();
    }
}
