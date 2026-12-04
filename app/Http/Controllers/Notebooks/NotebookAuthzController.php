<?php

namespace App\Http\Controllers\Notebooks;

use App\Http\Controllers\Controller;
use App\Models\Notebook;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * Caddy's forward_auth target for /marimo/*. Caddy sends the browser's cookies plus X-Forwarded-Uri, and passes the
 * request on to marimo only on a 2xx. Every HTTP request and websocket handshake to marimo comes through here.
 *
 *   /marimo/edit/...          notebooks.edit (the editor runs arbitrary Python)
 *   /marimo/apps/<slug>/...   notebooks.view, a published notebook, and a role allowed to see it
 *
 * Always a bare status, never a redirect: an iframe should show a refusal, not the login page.
 */
class NotebookAuthzController extends Controller
{
    public function __invoke(Request $request): Response
    {
        $user = $request->user();
        if (! $user || $user->status === 'inactive') {
            return $this->deny(401);
        }

        $path = (string) parse_url((string) $request->header('X-Forwarded-Uri', ''), PHP_URL_PATH);
        $path = rawurldecode($path);
        if ($path === '' || str_contains($path, '..') || str_contains($path, "\0")) {
            return $this->deny(403);
        }

        $edit = rtrim((string) config('notebooks.edit_base'), '/');
        $apps = rtrim((string) config('notebooks.apps_base'), '/');

        if ($path === $edit || str_starts_with($path, $edit.'/')) {
            return $user->can('notebooks.edit') ? $this->allow($user->id) : $this->deny(403);
        }

        if (str_starts_with($path, $apps.'/')) {
            $slug = explode('/', substr($path, strlen($apps) + 1), 2)[0];
            if (! $user->can('notebooks.view') || ! preg_match(Notebook::SLUG_PATTERN, $slug)) {
                return $this->deny(403);
            }
            $notebook = Notebook::where('slug', $slug)->first();

            return $notebook && $notebook->visibleTo($user) ? $this->allow($user->id) : $this->deny(403);
        }

        return $this->deny(403);
    }

    private function allow(int $userId): Response
    {
        return response('', 204)->header('X-Minerva-User', (string) $userId);
    }

    private function deny(int $status): Response
    {
        return response('', $status);
    }
}
