"""App-mode server: runs the published notebook snapshots read-only, code hidden.

Serves NOTEBOOKS_ROOT/published/<slug>.py at /marimo/apps/<slug>/. Caddy only forwards a request after Minerva's
/internal/notebooks/authz allowed it, and adds X-Minerva-Proxy; anything without that header (another local
process hitting the port directly) is refused.
"""

from __future__ import annotations

import hmac
import os

import marimo
import uvicorn
from starlette.types import ASGIApp, Receive, Scope, Send

SECRET = os.environ["MINERVA_NB_PROXY_SECRET"].encode()
PUBLISHED = os.environ["MINERVA_NB_PUBLISHED_DIR"]
PORT = int(os.environ["MINERVA_NB_APPS_PORT"])


class RequireProxy:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket"):
            given = dict(scope["headers"]).get(b"x-minerva-proxy", b"")
            if not hmac.compare_digest(given, SECRET):
                if scope["type"] == "websocket":
                    await send({"type": "websocket.close", "code": 1008})
                    return
                await send({"type": "http.response.start", "status": 403, "headers": [(b"content-type", b"text/plain")]})
                await send({"type": "http.response.body", "body": b"forbidden"})
                return
        await self.app(scope, receive, send)


app = RequireProxy(
    marimo.create_asgi_app(include_code=False, quiet=True)
    .with_dynamic_directory(path="/marimo/apps", directory=PUBLISHED)
    .build()
)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, proxy_headers=True, forwarded_allow_ips="127.0.0.1", log_level="warning")
