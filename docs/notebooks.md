# Notebooks (marimo)

Admins write reactive Python notebooks ([marimo](https://marimo.io)) on Minerva's data inside Minerva, and publish them as read-only apps for other users.

- **Editing** (`notebooks.edit`, admins only): `/notebooks/<slug>/edit` frames the marimo editor. It supports reactive cells, `mo.ui` widgets, SQL cells, and charts with plotly, altair or matplotlib.
- **Apps** (`notebooks.view`): `/notebooks/<slug>` frames a frozen copy of the notebook with the code hidden. Viewers can use its widgets, but they can't change its code.
- **Publishing:** "Publish" copies the editor's last save into `published/`. Viewers keep seeing that copy until the next publish. The list marks notebooks whose code has changed since.
- **Visibility:** each notebook can be limited to some roles (the pencil button in the list). If none are chosen, everyone with `notebooks.view` can open it.

## How it fits together

```
Browser ─► Caddy ─┬─ /marimo/edit/*  ─ forward_auth ─► Laravel /internal/notebooks/authz ─► marimo edit   127.0.0.1:2718 (dev 2728)
                  ├─ /marimo/apps/*  ─ forward_auth ─► Laravel /internal/notebooks/authz ─► apps_server  127.0.0.1:2719 (dev 2729)
                  └─ everything else ─► php-fpm (the /notebooks pages put the above in an iframe)

marimo ─► Postgres 127.0.0.1 as minerva_nb_<env>: SELECT on an allow-list of tables only
Files:  /srv/minerva-notebooks/<env>/workspace/<slug>.py   what the editor opens and saves
        /srv/minerva-notebooks/<env>/published/<slug>.py   frozen copies the app server runs
```

- **Registry:** Laravel keeps the list in the `notebooks` table (title, who, published revision, visible roles). The code itself lives only in the files. Files created from marimo's own file browser are added to the list automatically.
- **Authz:** `NotebookAuthzController` checks every request and websocket handshake to marimo. It returns 401 or 403, never a redirect.
- **Secrets:** Caddy adds marimo's token (`Authorization: Bearer`) and a proxy secret (`X-Minerva-Proxy`) to each request, so the browser never sees either. It also strips the Minerva session cookie before the request reaches marimo.

## Security model

marimo runs arbitrary Python, so the services are confined. This uses systemd, because Docker would cost too much on this 4 GB VPS.

| Concern | Control |
| --- | --- |
| Who can run code | Only `notebooks.edit` (admins). Viewers can only use the widgets of a frozen copy. |
| Reaching marimo directly | The ports listen on loopback only. The editor needs its token and the app server needs the proxy secret. Both live only in root-owned files and Caddy's environment. |
| Files | Each environment has its own user (`mnb-prod`, `mnb-dev`). Everything is read-only except that environment's `workspace/`. `/home`, `/root`, `/etc/caddy`, `/etc/minerva-nb` and Postgres data are hidden, and the apps server can't see `workspace/`. |
| Network | `IPAddressDeny=any` plus `IPAddressAllow=localhost`: no internet, so no `pip install` and no data leaving at runtime. An nftables table (`/etc/minerva-nb/nftables.nft`, loaded by the units on every start) also limits the `mnb-*` users to new connections to Postgres, so notebooks can't reach Caddy's admin API or the internal apps behind Authelia. |
| Database | Role `minerva_nb_<env>` has SELECT on an allow-list of business tables (`db-role.sql`), not on users, sessions, tokens, AI chats or the activity log. Each transaction is read-only, with a 60 s statement timeout and 10 connections at most. |
| Resources | Prod editor: 1 GB and 1.5 CPU. Prod apps: 768 MB and 1 CPU. Dev units: 512 MB each. A notebook that goes over is killed, and the service keeps running (`OOMPolicy=continue`). |
| Privileges | No capabilities, `NoNewPrivileges`, private /tmp and devices, private user namespace, system call filter (blocked calls fail with EPERM instead of killing the process). |
| Framing | `/marimo/*` may be framed only by Minerva itself (`SAMEORIGIN`); the rest of the site stays `DENY`. |

Known limitations:
- A notebook runs with its environment's `mnb-<env>` rights. Any admin's code can read the other notebooks of that environment and the read-only database URL. That's acceptable while only admins edit.
- In marimo's editor, one notebook is one session: two admins in the same file take it over from each other.

## Setting it up (once per environment)

```bash
# On the VPS, from the deployed checkout:
sudo /home/anufaroot/deploy/minerva-dev/deploy/notebooks/install.sh dev --enable
```

`install.sh` is idempotent. It does the following:
1. Creates the user and the folders.
2. Installs Python 3.12 (uv) and the hash-pinned packages from `requirements.txt`.
3. Generates the secrets in `/etc/minerva-nb/`.
4. Creates the Postgres role.
5. Installs the systemd units and the Caddy snippet.

It then prints the remaining manual steps:
1. **Caddy:** add `import /etc/caddy/sites/minerva-notebooks.caddy` at the top of `/etc/caddy/Caddyfile`, and `import minerva-notebooks-<env>` inside the site right after `import minerva-headers`. Validate, then **restart** Caddy. A reload doesn't re-read `caddy.env`.
2. **Laravel `.env`:** set `NOTEBOOKS_ENABLED=true` and `NOTEBOOKS_ROOT=/srv/minerva-notebooks/<env>`, then run `php artisan optimize`.
3. **php-fpm:** restart it once, so the pools pick up the `mnb-<env>` group. Laravel needs it to write new notebooks and published copies.

Prod services start on install. Dev units are installed but only started with `--enable`, because memory is tight.

## Day to day

- **Deploys:** `deploy/deploy.sh` runs `install.sh <env> --update` when `deploy/notebooks/` changed. That resyncs the packages, the helper and the units, then restarts the services. The Caddy snippet is only copied by a full `install.sh` run.
- **Adding a Python package:** add it to `requirements.in`, then regenerate the lockfile with the command at the top of `requirements.txt`. Deploy to dev and test there before prod.
- **Opening more tables to notebooks:** add them to the allow-list in `db-role.sql`, then run a full `install.sh <env>`. Keep user, auth and log tables out.
- **Logs:** `journalctl -u minerva-nb-edit@prod -u minerva-nb-apps@prod`.
- **Backups:** `php artisan notebooks:backup` runs nightly at 02:15 and writes a tarball of `workspace/` and `published/` to the `neo` disk under `backups/notebooks/`. Restore with `tar -xzf … -C /srv/minerva-notebooks/<env>`.

## In a notebook

```python
import marimo as mo
import minerva_nb

minerva_nb.tables()                                   # what this notebook may read
df = mo.sql("SELECT * FROM reeds LIMIT 100", engine=minerva_nb.engine)
df = minerva_nb.query("SELECT * FROM reeds WHERE status = :s", s="in_stock")
```
