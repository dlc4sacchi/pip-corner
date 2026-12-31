#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

uuid=pip-corner@dlc4sacchi.github.io
dest="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"
hook_dir="$HOME/.local/lib/pip-corner"
drop_in="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/org.gnome.Shell@user.service.d/pip-early-scroll.conf"

# The local installer and the standalone ZIP ship the same JavaScript modules.
modules=(aspect.js corners.js motion.js overview.js placement.js titles.js)
if (( $# == 1 )) && [[ $1 == --pack ]]; then
    exec gnome-extensions pack --force --podir=po --extra-source=LICENSE "${modules[@]/#/--extra-source=}" .
fi
if (( $# > 1 )) || [[ $# == 1 && $1 != --plain-scroll ]]; then
    echo "Usage: $0 [--plain-scroll | --pack]" >&2
    exit 2
fi
if [[ $dest -ef . && ! -L $dest ]]; then
    echo "Run this from a cloned folder, not from the installed extension." >&2
    exit 1
fi

build=$(mktemp -d)
pending=
staged=
cleanup() {
    # If the swap didn't finish, put the old version back.
    if [[ -n $staged && ! -e $dest && ! -L $dest ]]; then
        mv -T -- "$staged.old" "$dest" 2>/dev/null || true
    fi
    rm -rf -- "$build" ${staged:+"$staged" "$staged.old"} ${pending:+"$pending"}
}
trap cleanup EXIT
glib-compile-schemas --strict --targetdir="$build" schemas
for po_file in po/*.po; do
    lang=$(basename "$po_file" .po)
    msgfmt --check-format "$po_file" -o "$build/$lang.mo"
done

if [[ ${1:-} == --plain-scroll ]]; then
    "${CC:-cc}" -O2 -shared -fPIC early-scroll.c -ldl -o "$build/early-scroll.so"
    cat > "$build/hook.conf" <<'CONF'
[Service]
Environment=LD_PRELOAD=%h/.local/lib/pip-corner/early-scroll.so
CONF
    if [[ -e $drop_in ]] && ! cmp -s "$build/hook.conf" "$drop_in"; then
        echo "Existing custom GNOME Shell configuration at $drop_in. Leaving it unchanged." >&2
        exit 1
    fi
fi

# A running Shell keeps the settings schema open, and crashes if the file changes under it.
# So put a complete new folder in place and never write into the old one.
mkdir -p "$(dirname "$dest")"
staged=$(mktemp -d "$dest.XXXXXX")
chmod 755 "$staged"
install -d "$staged/schemas"
install -m 644 metadata.json extension.js prefs.js "${modules[@]}" "$staged/"
install -m 644 schemas/*.xml "$build/gschemas.compiled" "$staged/schemas/"
for mo in "$build"/*.mo; do
    lang=$(basename "$mo" .mo)
    install -Dm 644 "$mo" "$staged/locale/$lang/LC_MESSAGES/$uuid.mo"
done
if [[ -e $dest || -L $dest ]]; then
    mv -T -- "$dest" "$staged.old"
fi
mv -T -- "$staged" "$dest"

if [[ ${1:-} == --plain-scroll ]]; then
    # Replace the library atomically. Shell may still have the old inode mapped.
    install -d "$hook_dir"
    pending=$(mktemp "$hook_dir/.early-scroll.XXXXXX")
    install -m 755 "$build/early-scroll.so" "$pending"
    mv -fT -- "$pending" "$hook_dir/early-scroll.so"
    install -Dm 644 "$build/hook.conf" "$drop_in"
    systemctl --user daemon-reload
fi

printf 'Installed to %s\nLog out and back in, then enable with:\n  gnome-extensions enable %s\n' "$dest" "$uuid"
