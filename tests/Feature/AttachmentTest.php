<?php

namespace Tests\Feature;

use App\Models\Attachment;
use App\Models\CreelType;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

class AttachmentTest extends TestCase
{
    use RefreshDatabase;

    private CreelType $record;

    protected function setUp(): void
    {
        parent::setUp();

        // Any model works as an attachable; creel types stand in for the reed module here.
        config([
            'attachments.disk' => 'local',
            'attachments.types' => ['creel' => [
                'model' => CreelType::class,
                'view' => 'creel-types.view',
                'edit' => 'creel-types.manage',
            ]],
        ]);
        Storage::fake('local', ['serve' => true]);

        $this->record = CreelType::create(['name' => 'A', 'torque_min' => 1, 'torque_max' => 2]);
    }

    private function user(array $perms): User
    {
        foreach ($perms as $p) {
            Permission::findOrCreate($p, 'web');
        }

        return User::factory()->withoutTwoFactor()->create()->givePermissionTo($perms);
    }

    private function upload(User $user, array $files)
    {
        return $this->actingAs($user)->post("/attachments/creel/{$this->record->id}", ['files' => $files], ['Accept' => 'application/json']);
    }

    public function test_an_editor_uploads_a_photo_and_it_is_stored_privately_under_the_record(): void
    {
        $editor = $this->user(['creel-types.view', 'creel-types.manage']);

        $this->upload($editor, [UploadedFile::fake()->image('reed photo.jpg')])
            ->assertCreated()
            ->assertJsonPath('data.0.original_name', 'reed photo.jpg')
            ->assertJsonPath('data.0.is_image', true);

        $attachment = Attachment::sole();
        $this->assertStringStartsWith("attachments/creel/{$this->record->id}/", $attachment->path);
        $this->assertStringEndsWith('.jpg', $attachment->path);
        Storage::disk('local')->assertExists($attachment->path);
        $this->assertSame($editor->id, $attachment->uploaded_by);
    }

    public function test_viewers_can_list_and_open_but_not_upload_or_delete(): void
    {
        $editor = $this->user(['creel-types.view', 'creel-types.manage']);
        $this->upload($editor, [UploadedFile::fake()->create('spec.pdf', 100, 'application/pdf')])->assertCreated();
        $attachment = Attachment::sole();

        $viewer = $this->user(['creel-types.view']);
        $this->actingAs($viewer)->getJson("/attachments/creel/{$this->record->id}")
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonMissingPath('data.0.path');
        $this->actingAs($viewer)->get("/attachments/file/{$attachment->id}")->assertRedirect();

        $this->upload($viewer, [UploadedFile::fake()->image('x.png')])->assertForbidden();
        $this->actingAs($viewer)->deleteJson("/attachments/file/{$attachment->id}")->assertForbidden();

        $stranger = $this->user([]);
        $this->actingAs($stranger)->getJson("/attachments/creel/{$this->record->id}")->assertForbidden();
        $this->actingAs($stranger)->get("/attachments/file/{$attachment->id}")->assertForbidden();
    }

    public function test_deleting_an_attachment_removes_the_object(): void
    {
        $editor = $this->user(['creel-types.view', 'creel-types.manage']);
        $this->upload($editor, [UploadedFile::fake()->image('x.png')])->assertCreated();
        $attachment = Attachment::sole();

        $this->actingAs($editor)->deleteJson("/attachments/file/{$attachment->id}")->assertOk();

        $this->assertDatabaseCount('attachments', 0);
        Storage::disk('local')->assertMissing($attachment->path);
    }

    public function test_unlisted_types_unknown_records_and_disallowed_files_are_rejected(): void
    {
        $editor = $this->user(['creel-types.view', 'creel-types.manage']);

        $this->actingAs($editor)->postJson('/attachments/user/1', ['files' => [UploadedFile::fake()->image('x.png')]])->assertNotFound();
        $this->actingAs($editor)->postJson('/attachments/creel/999999', ['files' => [UploadedFile::fake()->image('x.png')]])->assertNotFound();

        $this->upload($editor, [UploadedFile::fake()->create('run.php', 1, 'text/x-php')])->assertUnprocessable();
        $this->upload($editor, [UploadedFile::fake()->create('big.pdf', 20000, 'application/pdf')])->assertUnprocessable();

        $this->assertDatabaseCount('attachments', 0);
    }
}
