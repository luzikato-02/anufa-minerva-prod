#!/bin/bash
# Installs or updates the Minerva notebook services (marimo) for one environment. Idempotent; run as root:
#
#   sudo deploy/notebooks/install.sh <prod|dev> [--enable] [--update]
#
#   --enable   also enable and start the services (prod is always enabled; dev only with this flag,
#              because the VPS has about 2 GB of free memory)
#   --update   only resync the Python packages, the helper package and the units, then restart running services
#              (what deploy.sh runs when deploy/notebooks/ changed)
#
# What it does (see docs/notebooks.md):
#   user mnb-<env> and group, with anufaroot (php-fpm) added to the group
#   /srv/minerva-notebooks/<env>/{workspace,published}   setgid, group-writable
#   /opt/minerva-nb/python (Python 3.12 by uv), /opt/minerva-nb/<env>/venv (requirements.txt, hash-checked)
#   /etc/minerva-nb/<env>.env and <env>.token (generated once, root-only), /etc/minerva-nb/caddy.env
#   Postgres role minerva_nb_<env> (read-only, allow-listed tables), an nftables table that lets the mnb-* users
#   connect to Postgres only, systemd units, the Caddy snippet
#
# It never edits /etc/caddy/Caddyfile itself: it prints the two lines to add.
set -euo pipefail

ENV="${1:-}"
case "$ENV" in
    prod) EDIT_PORT=2718; APPS_PORT=2719; SITE=minerva.anufa.my.id ;;
    dev)  EDIT_PORT=2728; APPS_PORT=2729; SITE=minerva-dev.anufa.my.id ;;
    *)    echo "Usage: $0 <prod|dev> [--enable] [--update]" >&2; exit 1 ;;
esac
shift
ENABLE=0; UPDATE=0
for arg in "$@"; do
    case "$arg" in
        --enable) ENABLE=1 ;;
        --update) UPDATE=1 ;;
        *) echo "Unknown option $arg" >&2; exit 1 ;;
    esac
done
[ "$ENV" = prod ] && ENABLE=1

if [ "$(id -u)" -ne 0 ]; then
    echo "Run as root (sudo)." >&2
    exit 1
fi

SRC="$(cd "$(dirname "$0")" && pwd)"
APP_USER=anufaroot
APP_DIR="/home/$APP_USER/deploy/minerva-$ENV"
SVC_USER="mnb-$ENV"
ROOT="/srv/minerva-notebooks/$ENV"
OPT=/opt/minerva-nb
VENV="$OPT/$ENV/venv"
ETC=/etc/minerva-nb
UV="$OPT/tools/bin/uv"
export UV_PYTHON_INSTALL_DIR="$OPT/python" UV_CACHE_DIR="$OPT/cache"

step() { echo "==> $*"; }
secret() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40; }

sync_python() {
    step "Python 3.12 and packages ($VENV)"
    if [ ! -x "$UV" ]; then
        python3 -m venv "$OPT/tools"
        "$OPT/tools/bin/pip" install -q --upgrade pip uv
    fi
    "$UV" python install -q 3.12
    [ -x "$VENV/bin/python" ] || "$UV" venv -q --python 3.12 "$VENV"
    "$UV" pip sync -q --python "$VENV/bin/python" --require-hashes "$SRC/requirements.txt"
    # The helper package; its dependencies are already pinned above.
    "$UV" pip install -q --python "$VENV/bin/python" --no-deps --reinstall-package minerva-nb "$SRC"
    install -m 0644 "$SRC/apps_server.py" "$OPT/$ENV/apps_server.py"
    chmod -R a+rX "$OPT"
}

install_units() {
    step "systemd units"
    install -m 0644 "$SRC/minerva-nb-edit@.service" /etc/systemd/system/
    install -m 0644 "$SRC/minerva-nb-apps@.service" /etc/systemd/system/
    if [ "$ENV" = dev ]; then
        # Smaller caps for dev.
        for unit in edit apps; do
            mkdir -p "/etc/systemd/system/minerva-nb-$unit@dev.service.d"
            printf '[Service]\nMemoryMax=512M\nMemoryHigh=420M\nCPUQuota=100%%\n' \
                > "/etc/systemd/system/minerva-nb-$unit@dev.service.d/limits.conf"
        done
    fi
    # The browser's origin, which marimo checks on the kernel websocket.
    mkdir -p "/etc/systemd/system/minerva-nb-edit@$ENV.service.d"
    printf '[Service]\nEnvironment=MINERVA_NB_ORIGIN=https://%s\n' "$SITE" \
        > "/etc/systemd/system/minerva-nb-edit@$ENV.service.d/origin.conf"
    systemctl daemon-reload
}

restart_running() {
    for unit in "minerva-nb-edit@$ENV" "minerva-nb-apps@$ENV"; do
        if systemctl is-active --quiet "$unit"; then
            systemctl restart "$unit"
            echo "    restarted $unit"
        fi
    done
}

if [ "$UPDATE" -eq 1 ]; then
    sync_python
    install_units
    restart_running
    step "Updated notebooks for $ENV"
    exit 0
fi

step "User $SVC_USER"
if ! id "$SVC_USER" >/dev/null 2>&1; then
    useradd --system --user-group --no-create-home --home-dir "/var/lib/minerva-nb/$ENV" --shell /usr/sbin/nologin "$SVC_USER"
fi
if ! id -nG "$APP_USER" | tr ' ' '\n' | grep -qx "$SVC_USER"; then
    usermod -aG "$SVC_USER" "$APP_USER"
    echo "    added $APP_USER to $SVC_USER: restart php8.3-fpm (not reload) so the pools pick up the group"
fi

step "Notebook folders under $ROOT"
install -d -m 0755 -o root -g root /srv/minerva-notebooks
install -d -m 2770 -o "$SVC_USER" -g "$SVC_USER" "$ROOT" "$ROOT/workspace" "$ROOT/published"

sync_python

step "Secrets in $ETC"
install -d -m 0700 -o root -g root "$ETC"
DB_NAME="$(grep -E '^DB_DATABASE=' "$APP_DIR/.env" | cut -d= -f2- | tr -d '"')"
[ -n "$DB_NAME" ] || { echo "No DB_DATABASE in $APP_DIR/.env" >&2; exit 1; }
DB_ROLE="minerva_nb_$ENV"
if [ ! -f "$ETC/$ENV.env" ]; then
    DB_PASSWORD="$(secret)"
    cat > "$ETC/$ENV.env" <<EOF
# Minerva notebooks ($ENV). Generated by deploy/notebooks/install.sh; root-only.
MINERVA_NB_DATABASE_URL=postgresql+psycopg://$DB_ROLE:$DB_PASSWORD@127.0.0.1:5432/$DB_NAME
MINERVA_NB_PROXY_SECRET=$(secret)
MINERVA_NB_EDIT_PORT=$EDIT_PORT
MINERVA_NB_APPS_PORT=$APPS_PORT
EOF
    chmod 0600 "$ETC/$ENV.env"
fi
if [ ! -f "$ETC/$ENV.token" ]; then
    secret > "$ETC/$ENV.token"
    chmod 0600 "$ETC/$ENV.token"
fi
DB_PASSWORD="$(grep -E '^MINERVA_NB_DATABASE_URL=' "$ETC/$ENV.env" | sed -E 's#^[^:]+://[^:]+:([^@]+)@.*#\1#')"
PROXY_SECRET="$(grep -E '^MINERVA_NB_PROXY_SECRET=' "$ETC/$ENV.env" | cut -d= -f2-)"

# Caddy reads both environments' secrets from one file at start.
UPPER="$(echo "$ENV" | tr '[:lower:]' '[:upper:]')"
touch "$ETC/caddy.env"
chmod 0600 "$ETC/caddy.env"
sed -i "/^MINERVA_NB_${UPPER}_/d" "$ETC/caddy.env"
{
    echo "MINERVA_NB_${UPPER}_EDIT_TOKEN=$(cat "$ETC/$ENV.token")"
    echo "MINERVA_NB_${UPPER}_PROXY_SECRET=$PROXY_SECRET"
} >> "$ETC/caddy.env"
# Placeholders for the other environment, so the Caddyfile adapts before it is installed.
for other in PROD DEV; do
    grep -q "^MINERVA_NB_${other}_EDIT_TOKEN=" "$ETC/caddy.env" || echo "MINERVA_NB_${other}_EDIT_TOKEN=$(secret)" >> "$ETC/caddy.env"
    grep -q "^MINERVA_NB_${other}_PROXY_SECRET=" "$ETC/caddy.env" || echo "MINERVA_NB_${other}_PROXY_SECRET=$(secret)" >> "$ETC/caddy.env"
done

step "Firewall: notebook users may connect to Postgres only"
# getent fails when one of the users does not exist yet (only one env installed).
UIDS="$( (getent passwd mnb-prod mnb-dev || true) | cut -d: -f3 | paste -sd,)"
cat > "$ETC/nftables.nft" <<EOF
# Generated by deploy/notebooks/install.sh. Loaded by the minerva-nb units on every start.
table inet minerva_nb
delete table inet minerva_nb
table inet minerva_nb {
    chain output {
        type filter hook output priority 0; policy accept;
        meta skuid { $UIDS } ct state new ip daddr 127.0.0.1 tcp dport 5432 accept
        meta skuid { $UIDS } ct state new ip6 daddr ::1 tcp dport 5432 accept
        meta skuid { $UIDS } ct state new counter drop
    }
}
EOF
chmod 0600 "$ETC/nftables.nft"
nft -f "$ETC/nftables.nft"

step "Postgres role $DB_ROLE on $DB_NAME"
# Piped in: the postgres user cannot read files under /home.
(cd / && sudo -u postgres psql -q -d "$DB_NAME" -v db="$DB_NAME" -v role="$DB_ROLE" -v password="$DB_PASSWORD") < "$SRC/db-role.sql"

install_units

step "Caddy snippet"
install -d -m 0755 /etc/caddy/sites
install -m 0644 "$SRC/../caddy/minerva-notebooks.caddy" /etc/caddy/sites/minerva-notebooks.caddy
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=%s/caddy.env\n' "$ETC" > /etc/systemd/system/caddy.service.d/minerva-nb.conf
systemctl daemon-reload

if [ "$ENABLE" -eq 1 ]; then
    step "Starting services"
    systemctl enable --now "minerva-nb-edit@$ENV" "minerva-nb-apps@$ENV"
    restart_running
else
    echo "    dev services installed but not started: systemctl start minerva-nb-edit@dev minerva-nb-apps@dev"
fi

cat <<EOF

==> Installed notebooks for $ENV. Remaining manual steps:
  1. /etc/caddy/Caddyfile: add near the top
         import /etc/caddy/sites/minerva-notebooks.caddy
     and inside the $SITE site, right after 'import minerva-headers':
         import minerva-notebooks-$ENV
  2. sudo bash -c 'set -a; . $ETC/caddy.env; caddy validate --config /etc/caddy/Caddyfile'
     then systemctl restart caddy (restart, not reload, so it reads caddy.env)
  3. In $APP_DIR/.env: NOTEBOOKS_ENABLED=true and NOTEBOOKS_ROOT=$ROOT, then php artisan optimize
  4. If $APP_USER was just added to $SVC_USER: systemctl restart php8.3-fpm
EOF
