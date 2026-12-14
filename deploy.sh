#!/usr/bin/env bash
# Deploy petkit-fountain-card.js to a Home Assistant instance over SSH (developer helper;
# end users install from the GitHub release or HACS instead, see README).
#
# Settings come from deploy.json (git-ignored; copy deploy.example.json). Override the
# file with DEPLOY_CONFIG=/path/to/file.json.
#
#  1. copies the JS to <config_dir>/<card_dir>/petkit-fountain-card.js (skipped if identical), and
#     every file in assets/local/ (git-ignored: e.g. your own fountain.png for the `image:` option)
#     next to it
#  2. sets `?v=<VERSION>` on the `<url_path>` entry in configuration.yaml (frontend:
#     extra_module_url), backing the file up first; nothing else in the file is touched
#  3. only if that URL changed and restart_with_ha_cli is true: `ha core check`,
#     `ha core restart`, then waits for ha_url to answer 200
#
# DRY_RUN=1 ./deploy.sh  -> read-only: reports what would change, writes nothing.
set -euo pipefail
cd "$(dirname "$0")"

CONF=${DEPLOY_CONFIG:-deploy.json}
[ -f "$CONF" ] || { echo "Missing $CONF (copy deploy.example.json and fill it in)" >&2; exit 1; }
DRY=${DRY_RUN:-0}

cfg() {  # cfg <key path, dotted> [default]
  python3 - "$CONF" "$1" "${2-}" <<'PY'
import json, sys
v = json.load(open(sys.argv[1]))
for k in sys.argv[2].split('.'):
    v = v.get(k) if isinstance(v, dict) else None
if v is None:
    v = sys.argv[3]
print(str(v).lower() if isinstance(v, bool) else v)
PY
}

SSH_TARGET=$(cfg ssh_target)
HOP_TARGET=$(cfg hop.target)
HOP_KEY=$(cfg hop.identity_file)
HOP_SUDO=$(cfg hop.sudo false)
CONFIG_DIR=$(cfg config_dir /config)
CARD_DIR=$(cfg card_dir www/petkit-fountain-card)
URL_PATH=$(cfg url_path /local/petkit-fountain-card/petkit-fountain-card.js)
HA_URL=$(cfg ha_url http://127.0.0.1:8123)
RESTART=$(cfg restart_with_ha_cli true)
[ -n "$SSH_TARGET" ] || { echo "ssh_target is empty in $CONF" >&2; exit 1; }

HOP=""
if [ -n "$HOP_TARGET" ]; then
  HOP="ssh -o BatchMode=yes ${HOP_KEY:+-i $HOP_KEY} $HOP_TARGET"
  [ "$HOP_SUDO" = true ] && HOP="sudo -n $HOP"
fi

remote() { ssh -o BatchMode=yes "$SSH_TARGET" "$HOP sh -s"; }   # runs stdin as a script on HA
on_ssh_target() { ssh -o BatchMode=yes "$SSH_TARGET" "$@"; }

FILE=petkit-fountain-card.js
VERSION=$(sed -n "s/^const VERSION = '\([^']*\)';/\1/p" "$FILE")
[ -n "$VERSION" ] || { echo "VERSION not found in $FILE" >&2; exit 1; }
URL="$URL_PATH?v=$VERSION"
DEST="$CONFIG_DIR/$CARD_DIR/$FILE"
YAML="$CONFIG_DIR/configuration.yaml"

copy_file() {  # copy_file <local file> <remote path>
  local src=$1 dest=$2 sum remote_sum
  sum=$(shasum -a 1 "$src" | cut -d' ' -f1)
  remote_sum=$(echo "sha1sum '$dest' 2>/dev/null | cut -d' ' -f1" | remote || true)
  if [ "$remote_sum" = "$sum" ]; then
    echo "$(basename "$src") already deployed (identical)"
  elif [ "$DRY" = 1 ]; then
    echo "[dry run] would copy $src to $dest"
  else
    echo "Copying $src to $dest"
    { echo "set -e; mkdir -p '$(dirname "$dest")'; base64 -d > '$dest.tmp' <<'B64'"
      base64 < "$src"
      echo "B64"
      echo "mv '$dest.tmp' '$dest'; sha1sum '$dest' | cut -d' ' -f1"; } | remote | grep -qx "$sum" \
      || { echo "copy of $src failed (checksum mismatch)" >&2; exit 1; }
  fi
}

copy_file "$FILE" "$DEST"
for asset in assets/local/*; do
  [ -f "$asset" ] && copy_file "$asset" "$(dirname "$DEST")/$(basename "$asset")"
done

CHANGED=$(remote <<EOF
set -e
C='$YAML'
if grep -qF '$URL' "\$C"; then echo no; exit 0; fi
grep -qF '$URL_PATH' "\$C" || { echo "no '$URL_PATH' entry in \$C (add it under frontend: extra_module_url)" >&2; exit 1; }
if [ '$DRY' = 1 ]; then echo would; exit 0; fi
cp "\$C" "\$C.bak-\$(date +%Y%m%d-%H%M%S)"
sed 's#$URL_PATH?v=[^ ]*#$URL#' "\$C" > "\$C.new" && cat "\$C.new" > "\$C" && rm -f "\$C.new"
echo yes
EOF
)

case "$CHANGED" in
  no) echo "configuration.yaml already loads $URL: no restart. Refresh the browser/app if the file changed." ;;
  would) echo "[dry run] would set extra_module_url to $URL$( [ "$RESTART" = true ] && echo ', run ha core check and restart Core')" ;;
  yes)
    echo "extra_module_url -> $URL"
    if [ "$RESTART" = true ]; then
      echo 'ha core check' | remote
      echo "Restarting Home Assistant Core"
      echo 'ha core restart' | remote
      for _ in $(seq 1 60); do
        code=$(on_ssh_target "curl -s -o /dev/null -w %{http_code} $HA_URL/" || true)
        [ "$code" = 200 ] && { echo "Home Assistant is back (200)"; break; }
        sleep 5
      done
    else
      echo "Restart Home Assistant to load the new URL."
    fi ;;
  *) echo "unexpected answer: $CHANGED" >&2; exit 1 ;;
esac
