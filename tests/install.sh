#!/usr/bin/env bash
# A failed install must leave the installed extension in place.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

root=$(mktemp -d /var/tmp/pip-install.XXXXXX)
trap 'rm -rf -- "$root"' EXIT
export HOME="$root" XDG_DATA_HOME="$root/data" XDG_CONFIG_HOME="$root/config"
extensions="$XDG_DATA_HOME/gnome-shell/extensions"
installed="$extensions/pip-corner@dlc4sacchi.github.io"

./install.sh >/dev/null
touch "$installed/first-install"

# Let mv move the old folder away, then fail to put the new one in place.
mkdir "$root/bin"
cat > "$root/bin/mv" <<'MV'
#!/bin/bash
[[ ${@: -1} == */pip-corner@dlc4sacchi.github.io && ! -e ${@: -1} && ! -e $HOME/failed ]] &&
    { touch "$HOME/failed"; exit 1; }
exec /usr/bin/mv "$@"
MV
chmod +x "$root/bin/mv"
if PATH="$root/bin:$PATH" ./install.sh >/dev/null; then
    echo "The install should have failed" >&2
    exit 1
fi
[[ -e $installed/first-install && -e $installed/extension.js ]]

./install.sh >/dev/null
[[ ! -e $installed/first-install && -e $installed/extension.js ]]
[[ $(ls "$extensions") == "${installed##*/}" ]]
echo PASS
