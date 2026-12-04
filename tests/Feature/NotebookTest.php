<?php

namespace Tests\Feature;

use App\Models\Notebook;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Tests\TestCase;

class NotebookTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = sys_get_temp_dir().'/minerva-notebooks-test-'.uniqid();
        config(['notebooks.root' => $this->root]);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->root);
        parent::tearDown();
    }

    private function user(array $perms, ?string $role = null): User
    {
        foreach ($perms as $p) {
            Permission::findOrCreate($p, 'web');
        }
        $user = User::factory()->withoutTwoFactor()->create()->givePermissionTo($perms);
        if ($role) {
            $user->assignRole(Role::findOrCreate($role, 'web'));
        }

        return $user;
    }

    private function admin(): User
    {
        return $this->user(['notebooks.view', 'notebooks.edit'], 'admin');
    }

    private function viewer(string $role = 'analyst'): User
    {
        return $this->user(['notebooks.view'], $role);
    }

    private function authz(?User $user, string $uri)
    {
        if (! $user) {
            $this->app['auth']->forgetGuards();
        }
        $request = $user ? $this->actingAs($user) : $this;

        return $request->get('/internal/notebooks/authz', ['X-Forwarded-Uri' => $uri]);
    }

    private function createNotebook(User $admin, string $title = 'Tension Overview'): array
    {
        return $this->actingAs($admin)->postJson('/notebook-registry', ['title' => $title])->assertCreated()->json('data');
    }

    public function test_create_writes_a_marimo_file_from_the_template(): void
    {
        $nb = $this->createNotebook($this->admin());

        $this->assertSame('tension-overview', $nb['slug']);
        $code = file_get_contents("{$this->root}/workspace/tension-overview.py");
        $this->assertStringContainsString('app = marimo.App(', $code);
        $this->assertStringContainsString('mo.md("# Tension Overview")', $code);
        $this->assertStringContainsString('engine=minerva_nb.engine', $code);

        $this->assertSame('tension-overview-2', $this->createNotebook($this->admin())['slug']);
    }

    public function test_only_editors_can_create_or_open_the_editor(): void
    {
        $viewer = $this->viewer();
        $this->actingAs($viewer)->postJson('/notebook-registry', ['title' => 'X'])->assertForbidden();
        $nb = $this->createNotebook($this->admin());
        $this->actingAs($viewer)->get("/notebooks/{$nb['slug']}/edit")->assertForbidden();
        $this->actingAs($viewer)->deleteJson("/notebook-registry/{$nb['id']}")->assertForbidden();
    }

    public function test_publish_freezes_a_snapshot_and_reports_staleness(): void
    {
        $admin = $this->admin();
        $nb = $this->createNotebook($admin);
        $workspace = "{$this->root}/workspace/{$nb['slug']}.py";
        $published = "{$this->root}/published/{$nb['slug']}.py";

        $data = $this->actingAs($admin)->postJson("/notebook-registry/{$nb['id']}/publish")->assertOk()->json('data');
        $this->assertFileEquals($workspace, $published);
        $this->assertNotNull($data['published_at']);
        $this->assertFalse($data['stale']);

        file_put_contents($workspace, file_get_contents($workspace)."\n# edited\n");
        $row = collect($this->actingAs($admin)->getJson('/notebook-registry')->json('data'))->firstWhere('id', $nb['id']);
        $this->assertTrue($row['stale']);
        $this->assertStringNotContainsString('# edited', file_get_contents($published));

        $this->actingAs($admin)->postJson("/notebook-registry/{$nb['id']}/unpublish")->assertOk();
        $this->assertFileDoesNotExist($published);
        $this->assertNull(Notebook::find($nb['id'])->published_at);
    }

    public function test_viewers_list_only_published_notebooks_visible_to_their_role(): void
    {
        Role::findOrCreate('engineer', 'web');
        $admin = $this->admin();
        $draft = $this->createNotebook($admin, 'Draft');
        $open = $this->createNotebook($admin, 'Open');
        $engineersOnly = $this->createNotebook($admin, 'Engineers Only');
        foreach ([$open, $engineersOnly] as $nb) {
            $this->actingAs($admin)->postJson("/notebook-registry/{$nb['id']}/publish")->assertOk();
        }
        $this->actingAs($admin)->patchJson("/notebook-registry/{$engineersOnly['id']}", ['visible_roles' => ['engineer']])->assertOk();

        $slugs = collect($this->actingAs($this->viewer('analyst'))->getJson('/notebook-registry')->json('data'))->pluck('slug');
        $this->assertEquals(['open'], $slugs->all());
        $this->assertArrayNotHasKey('stale', $this->actingAs($this->viewer())->getJson('/notebook-registry')->json('data.0'));

        $this->actingAs($this->viewer('engineer'))->get('/notebooks/engineers-only')->assertOk();
        $this->actingAs($this->viewer('analyst'))->get('/notebooks/engineers-only')->assertNotFound();
        $this->actingAs($this->viewer('analyst'))->get("/notebooks/{$draft['slug']}")->assertNotFound();
    }

    public function test_authz_gates_the_marimo_editor_and_apps(): void
    {
        $admin = $this->admin();
        $analyst = $this->viewer('analyst');
        $nb = $this->createNotebook($admin, 'Looms');

        // Editor: admins only, including its websocket and API paths.
        $this->authz(null, '/marimo/edit/')->assertStatus(401);
        $this->authz($analyst, '/marimo/edit/?file=looms.py')->assertForbidden();
        $this->authz($admin, '/marimo/edit/?file=looms.py')->assertNoContent()->assertHeader('X-Minerva-User', (string) $admin->id);
        $this->authz($admin, '/marimo/edit/ws?session_id=s1&file=looms.py')->assertNoContent();

        // Apps: only once published.
        $this->authz($analyst, '/marimo/apps/looms/')->assertForbidden();
        $this->actingAs($admin)->postJson("/notebook-registry/{$nb['id']}/publish")->assertOk();
        $this->authz($analyst, '/marimo/apps/looms/')->assertNoContent();
        $this->authz($analyst, '/marimo/apps/looms/assets/index.js')->assertNoContent();
        $this->authz($this->user([]), '/marimo/apps/looms/')->assertForbidden();

        // Anything odd is refused.
        $this->authz($analyst, '/marimo/apps/nope/')->assertForbidden();
        $this->authz($analyst, '/marimo/apps/looms/../../edit/')->assertForbidden();
        $this->authz($admin, '/marimo/apps/%2e%2e/edit/')->assertForbidden();
        $this->authz($admin, '/marimo/other')->assertForbidden();
        $this->authz($admin, '')->assertForbidden();
    }

    public function test_inactive_users_are_refused(): void
    {
        $admin = $this->admin();
        $admin->forceFill(['status' => 'inactive'])->save();

        $this->assertNotSame(204, $this->authz($admin, '/marimo/edit/')->status());
    }

    public function test_files_made_in_marimo_are_registered_and_bad_names_ignored(): void
    {
        File::ensureDirectoryExists("{$this->root}/workspace");
        file_put_contents("{$this->root}/workspace/scratch-pad.py", "import marimo\n");
        file_put_contents("{$this->root}/workspace/Bad Name.py", "import marimo\n");

        $slugs = collect($this->actingAs($this->admin())->getJson('/notebook-registry')->json('data'))->pluck('slug');
        $this->assertEquals(['scratch-pad'], $slugs->all());
    }

    public function test_delete_keeps_the_row_when_the_file_cannot_be_removed(): void
    {
        if (function_exists('posix_geteuid') && posix_geteuid() === 0) {
            $this->markTestSkipped('root ignores folder permissions');
        }
        $admin = $this->admin();
        $nb = $this->createNotebook($admin);
        chmod("{$this->root}/workspace", 0550);

        try {
            $this->actingAs($admin)->deleteJson("/notebook-registry/{$nb['id']}")->assertStatus(422);
        } finally {
            chmod("{$this->root}/workspace", 0770);
        }
        $this->assertDatabaseHas('notebooks', ['id' => $nb['id']]);
    }

    public function test_backup_uploads_a_tarball_of_the_notebook_files(): void
    {
        Storage::fake('neo');
        config(['backup.disk' => 'neo']);
        $this->createNotebook($this->admin(), 'Looms');

        $this->artisan('notebooks:backup')->assertSuccessful();

        $files = Storage::disk('neo')->files('backups/notebooks');
        $this->assertCount(1, $files);
        $tar = tempnam(sys_get_temp_dir(), 'nb-test-').'.tar.gz';
        file_put_contents($tar, Storage::disk('neo')->get($files[0]));
        exec('tar -tzf '.escapeshellarg($tar), $listing);
        @unlink($tar);
        $this->assertContains('workspace/looms.py', $listing);
    }

    public function test_delete_removes_row_and_files(): void
    {
        $admin = $this->admin();
        $nb = $this->createNotebook($admin);
        $this->actingAs($admin)->postJson("/notebook-registry/{$nb['id']}/publish")->assertOk();

        $this->actingAs($admin)->deleteJson("/notebook-registry/{$nb['id']}")->assertOk();
        $this->assertDatabaseMissing('notebooks', ['id' => $nb['id']]);
        $this->assertFileDoesNotExist("{$this->root}/workspace/{$nb['slug']}.py");
        $this->assertFileDoesNotExist("{$this->root}/published/{$nb['slug']}.py");
    }
}
