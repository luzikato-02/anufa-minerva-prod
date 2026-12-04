<?php

namespace App\Http\Controllers\Notebooks;

use App\Http\Controllers\Controller;
use App\Models\Notebook;
use App\Services\Notebooks\NotebookException;
use App\Services\Notebooks\NotebookWorkspace;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;
use Spatie\Permission\Models\Role;

/**
 * Pages and registry for marimo notebooks. Editing happens inside marimo itself (iframe on /marimo/edit); this
 * controller only creates, describes, publishes and deletes. Viewers see published notebooks they are allowed to.
 */
class NotebookController extends Controller
{
    public function __construct(private readonly NotebookWorkspace $workspace) {}

    public function page(): Response
    {
        return Inertia::render('notebooks', [
            'enabled' => (bool) config('notebooks.enabled'),
            'roles' => Role::where('guard_name', 'web')->orderBy('name')->pluck('name'),
        ]);
    }

    public function editor(string $slug): Response
    {
        $notebook = Notebook::where('slug', $slug)->firstOrFail();

        return Inertia::render('notebook-edit', [
            'enabled' => (bool) config('notebooks.enabled'),
            'notebook' => $this->present($notebook, true),
            'frameUrl' => config('notebooks.edit_base').'/?file='.rawurlencode($notebook->slug.'.py'),
        ]);
    }

    public function app(Request $request, string $slug): Response
    {
        $notebook = Notebook::where('slug', $slug)->firstOrFail();
        abort_unless($notebook->visibleTo($request->user()), 404);

        return Inertia::render('notebook-app', [
            'enabled' => (bool) config('notebooks.enabled'),
            'notebook' => $this->present($notebook, $request->user()->can('notebooks.edit')),
            'frameUrl' => config('notebooks.apps_base').'/'.$notebook->slug.'/',
        ]);
    }

    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $canEdit = $user->can('notebooks.edit');
        if ($canEdit) {
            $this->workspace->syncFromDisk($user);
        }

        $notebooks = Notebook::with(['creator:id,name', 'publisher:id,name'])->orderBy('title')->get()
            ->filter(fn (Notebook $n) => $canEdit || $n->visibleTo($user))
            ->map(fn (Notebook $n) => $this->present($n, $canEdit))
            ->values();

        return response()->json(['status' => 'success', 'data' => $notebooks]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'title' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:2000'],
        ]);
        $notebook = $this->workspace->create($data['title'], $data['description'] ?? null, $request->user());

        return response()->json(['status' => 'success', 'data' => $this->present($notebook, true)], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $notebook = Notebook::findOrFail($id);
        $roles = Role::where('guard_name', 'web')->pluck('name')->all();
        $data = $request->validate([
            'title' => ['sometimes', 'required', 'string', 'max:120'],
            'description' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'visible_roles' => ['sometimes', 'nullable', 'array'],
            'visible_roles.*' => ['string', 'in:'.implode(',', $roles)],
        ]);
        if (array_key_exists('visible_roles', $data)) {
            $data['visible_roles'] = empty($data['visible_roles']) ? null : array_values(array_unique($data['visible_roles']));
        }
        $notebook->fill($data + ['updated_by' => $request->user()->id])->save();

        return response()->json(['status' => 'success', 'data' => $this->present($notebook->fresh(), true)]);
    }

    public function publish(Request $request, int $id): JsonResponse
    {
        return $this->attempt(fn () => $this->workspace->publish(Notebook::findOrFail($id), $request->user()));
    }

    public function unpublish(Request $request, int $id): JsonResponse
    {
        return $this->attempt(fn () => $this->workspace->unpublish(Notebook::findOrFail($id), $request->user()));
    }

    public function destroy(int $id): JsonResponse
    {
        try {
            $this->workspace->delete(Notebook::findOrFail($id));
        } catch (NotebookException $e) {
            return response()->json(['status' => 'error', 'message' => $e->getMessage()], 422);
        }

        return response()->json(['status' => 'success']);
    }

    /** @param callable(): Notebook $action */
    private function attempt(callable $action): JsonResponse
    {
        try {
            $notebook = $action();
        } catch (NotebookException $e) {
            return response()->json(['status' => 'error', 'message' => $e->getMessage()], 422);
        }

        return response()->json(['status' => 'success', 'data' => $this->present($notebook->fresh(['creator:id,name', 'publisher:id,name']), true)]);
    }

    /** @return array<string, mixed> */
    private function present(Notebook $n, bool $forEditor): array
    {
        $row = [
            'id' => $n->id,
            'slug' => $n->slug,
            'title' => $n->title,
            'description' => $n->description,
            'published_at' => $n->published_at?->toIso8601String(),
            'published_by' => $n->publisher?->name,
            'updated_at' => $n->updated_at?->toIso8601String(),
        ];
        if ($forEditor) {
            $revision = $this->workspace->workspaceRevision($n->slug);
            $row += [
                'created_by' => $n->creator?->name,
                'visible_roles' => $n->visible_roles,
                'file_missing' => $revision === null,
                // The editor has saved changes since the snapshot viewers see.
                'stale' => $n->isPublished() && $revision !== null && $revision !== $n->published_revision,
            ];
        }

        return $row;
    }
}
