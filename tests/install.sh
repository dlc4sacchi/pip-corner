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
# Upgrading from a translated build should remove stale catalogs.
mkdir -p "$installed/locale"
touch "$installed/first-install" "$installed/locale/old.mo"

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
[[ ! -e $installed/first-install && ! -e $installed/locale && -e $installed/extension.js ]]
[[ $(ls "$extensions") == "${installed##*/}" ]]
# Packaging must not depend on the optional compiler or include test code.
# Use a private checkout so the test cannot overwrite a developer's release ZIP.
mkdir "$root/source"
cp -r *.js install.sh metadata.json LICENSE schemas "$root/source/"
(
    cd "$root/source"
    CC=false ./install.sh --pack
    export XDG_DATA_HOME="$root/zip"
    gnome-extensions install ./*.shell-extension.zip
    unpacked="$XDG_DATA_HOME/gnome-shell/extensions/${installed##*/}"
    cmp LICENSE "$unpacked/LICENSE"
    for file in *.js; do
        cmp "$file" "$installed/$file"
    done
    diff -qr --exclude=LICENSE "$installed" "$unpacked"
)
echo PASS
