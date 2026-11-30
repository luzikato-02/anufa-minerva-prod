<?php

namespace Tests\Feature;

use App\Models\Attachment;
use App\Models\ReedLocation;
use App\Models\ReedMovement;
use App\Models\ReedSpec;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

class ReedPhotosTest extends TestCase
{
    use RefreshDatabase;

    private ReedSpec $spec;

    private ReedLocation $location;

    protected function setUp(): void
    {
        parent::setUp();
        config(['attachments.disk' => 'local']);
        Storage::fake('local', ['serve' => true]);

        $this->spec = ReedSpec::create(['code' => 'RD-90', 'dents_per_10cm' => 90, 'width_mm' => 1600, 'reed_type' => 'flat', 'min_stock' => 0]);
        $this->location = ReedLocation::create(['code' => 'R01-S01']);
    }

    private function user(array $perms): User
    {
        foreach ($perms as $p) {
            Permission::findOrCreate($p, 'web');
        }

        return User::factory()->withoutTwoFactor()->create()->givePermissionTo($perms);
    }

    private function operator(): User
    {
        return $this->user(['reeds.view', 'reeds.operate']);
    }

    private function send(User $user, string $url, array $data)
    {
        return $this->actingAs($user)->post($url, $data, ['Accept' => 'application/json']);
    }

    private function photo(string $name = 'reed.jpg'): UploadedFile
    {
        return UploadedFile::fake()->image($name, 800, 600);
    }

    private function photosOf(int $movementId)
    {
        return Attachment::where('attachable_type', 'reed-movement')->where('attachable_id', $movementId)->get();
    }

    public function test_receipt_photos_are_stored_once_and_shown_on_every_reed_in_the_receipt(): void
    {
        $user = $this->operator();
        $reeds = $this->send($user, '/reed-inventory/receipts', [
            'reed_spec_id' => $this->spec->id,
            'quantity' => 3,
            'location_id' => $this->location->id,
            'photos' => [$this->photo('delivery.jpg'), $this->photo('slip.jpg')],
        ])->assertCreated()->json('data');

        $movements = ReedMovement::where('type', 'receive')->pluck('id');
        $this->assertCount(3, $movements);
        foreach ($movements as $id) {
            $this->assertCount(2, $this->photosOf($id));
        }
        $this->assertCount(2, Storage::disk('local')->allFiles('attachments/reed-movement'));

        $this->actingAs($user)->getJson("/reed-inventory/reeds/{$reeds[1]['id']}")
            ->assertOk()
            ->assertJsonCount(2, 'data.movements.0.photos')
            ->assertJsonPath('data.movements.0.photos.0.original_name', 'delivery.jpg');
    }

    public function test_mount_return_and_inspect_each_keep_their_own_photos(): void
    {
        $user = $this->operator();
        $id = $this->send($user, '/reed-inventory/receipts', ['reed_spec_id' => $this->spec->id, 'quantity' => 1, 'location_id' => $this->location->id])
            ->assertCreated()->json('data.0.id');

        $this->send($user, "/reed-inventory/reeds/{$id}/issue", ['loom_number' => 'L-27', 'photos' => [$this->photo('mounted.jpg')]])->assertOk();
        $this->send($user, "/reed-inventory/reeds/{$id}/return", ['meters_woven' => '1200', 'photos' => [$this->photo('returned.jpg')]])->assertOk();
        // Multipart sends the checklist as 1/0 strings.
        $this->send($user, "/reed-inventory/reeds/{$id}/inspect", [
            'grade' => 'B', 'checklist' => ['bent_dents' => '1'], 'location_id' => $this->location->id,
            'photos' => [$this->photo('dent-1.jpg'), $this->photo('dent-2.jpg')],
        ])->assertOk()->assertJsonPath('data.status', 'in_stock');

        $byType = ReedMovement::where('reed_id', $id)->get()->keyBy('type');
        $this->assertCount(0, $this->photosOf($byType['receive']->id));
        $this->assertSame(['mounted.jpg'], $this->photosOf($byType['issue']->id)->pluck('original_name')->all());
        $this->assertSame(['returned.jpg'], $this->photosOf($byType['return']->id)->pluck('original_name')->all());
        $this->assertCount(2, $this->photosOf($byType['inspect']->id));

        // The stable link redirects to a signed URL for anyone who can view reeds.
        $photo = $this->photosOf($byType['inspect']->id)->first();
        $this->actingAs($this->user(['reeds.view']))->get("/attachments/file/{$photo->id}")->assertRedirect();
    }

    public function test_a_refused_move_records_nothing_and_leaves_no_files_behind(): void
    {
        $user = $this->operator();
        $id = $this->send($user, '/reed-inventory/receipts', ['reed_spec_id' => $this->spec->id, 'quantity' => 1])
            ->assertCreated()->json('data.0.id');

        // In stock, so it can't be returned from a loom.
        $this->send($user, "/reed-inventory/reeds/{$id}/return", ['meters_woven' => 0, 'photos' => [$this->photo()]])->assertStatus(409);

        $this->assertSame(0, Attachment::count());
        $this->assertSame([], Storage::disk('local')->allFiles('attachments'));
    }

    public function test_a_retried_request_keeps_the_photos_of_its_first_attempt(): void
    {
        $user = $this->operator();
        $id = $this->send($user, '/reed-inventory/receipts', ['reed_spec_id' => $this->spec->id, 'quantity' => 1])
            ->assertCreated()->json('data.0.id');
        $body = ['loom_number' => 'L-1', 'client_uuid' => (string) Str::uuid()];

        $this->send($user, "/reed-inventory/reeds/{$id}/issue", $body + ['photos' => [$this->photo()]])->assertOk();
        $this->send($user, "/reed-inventory/reeds/{$id}/issue", $body + ['photos' => [$this->photo()]])->assertOk();

        $this->assertSame(1, ReedMovement::where('type', 'issue')->count());
        $this->assertSame(1, Attachment::count());
        $this->assertCount(1, Storage::disk('local')->allFiles('attachments'));
    }

    public function test_only_images_are_accepted_and_at_most_six(): void
    {
        $user = $this->operator();
        $id = $this->send($user, '/reed-inventory/receipts', ['reed_spec_id' => $this->spec->id, 'quantity' => 1])
            ->assertCreated()->json('data.0.id');

        $this->send($user, "/reed-inventory/reeds/{$id}/issue", ['loom_number' => 'L-1', 'photos' => [UploadedFile::fake()->create('notes.pdf', 10, 'application/pdf')]])
            ->assertUnprocessable()->assertJsonValidationErrors('photos.0');
        $this->send($user, "/reed-inventory/reeds/{$id}/issue", ['loom_number' => 'L-1', 'photos' => array_map(fn () => $this->photo(), range(1, 7))])
            ->assertUnprocessable()->assertJsonValidationErrors('photos');
    }

    public function test_a_shared_receipt_photo_is_removed_from_storage_only_with_its_last_row(): void
    {
        $user = $this->operator();
        $this->send($user, '/reed-inventory/receipts', ['reed_spec_id' => $this->spec->id, 'quantity' => 2, 'photos' => [$this->photo()]])->assertCreated();
        [$first, $second] = Attachment::orderBy('id')->get();

        $first->delete();
        $this->assertTrue(Storage::disk('local')->exists($second->path));
        $second->delete();
        $this->assertFalse(Storage::disk('local')->exists($second->path));
    }

    public function test_adding_or_deleting_photos_afterwards_needs_reeds_manage(): void
    {
        $user = $this->operator();
        $this->send($user, '/reed-inventory/receipts', ['reed_spec_id' => $this->spec->id, 'quantity' => 1, 'photos' => [$this->photo()]])->assertCreated();
        $photo = Attachment::first();

        $this->actingAs($user)->deleteJson("/attachments/file/{$photo->id}")->assertForbidden();
        $this->actingAs($this->user(['reeds.view', 'reeds.manage']))->deleteJson("/attachments/file/{$photo->id}")->assertOk();
    }
}
