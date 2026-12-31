#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

tiling=tiling-assistant@leleat-on-github
extensions_dir="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
dock=dash-to-dock@micxgx.gmail.com

# Isolate the bus, Wayland socket, extensions and settings from the desktop.
root=$(mktemp -d)
# The document portal and GVfs mount themselves in the runtime folder.
cleanup() {
    for mount in doc gvfs; do
        fusermount3 -uqz "$root/run/$mount" || true
    done
    rm -rf "$root"
}
trap cleanup EXIT
export HOME="$root" XDG_RUNTIME_DIR="$root/run" XDG_DATA_HOME="$root/data"
export XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache"
export GTK_A11Y=none GSETTINGS_BACKEND=keyfile WAYLAND_DISPLAY=pip-test LIBGL_ALWAYS_SOFTWARE=1
# A Shell that is still closing would write its cache back after the cleanup.
export MESA_SHADER_CACHE_DISABLE=true
unset DISPLAY WAYLAND_SOCKET DBUS_SESSION_BUS_ADDRESS SESSION_MANAGER
mkdir -m 700 "$XDG_RUNTIME_DIR"
uuid=pip-corner@dlc4sacchi.github.io
if [[ -n ${PIP_TEST_ZIP:-} ]]; then
    gnome-extensions install "$PIP_TEST_ZIP"
    export PIP_TEST_NO_HOOK=1
else
    ./install.sh > /dev/null
fi
dest="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
mv "$dest/extension.js" "$dest/manager.js"
cp tests/shell.js "$dest/extension.js"
cp -r tests/shell "$dest/"
mv "$dest/prefs.js" "$dest/preferences.js"
cp tests/preferences.js "$dest/prefs.js"
mkdir -p "$XDG_DATA_HOME/applications"
cat > "$XDG_DATA_HOME/applications/org.example.PipTest.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Test Player
Exec=gjs
Icon=video-x-generic
EOF
cp tests/window.js "$root/"
if [[ ${PIP_TEST_NO_HOOK:-0} != 1 ]]; then
    cc -Wall -Wextra -Werror -O2 -shared -fPIC early-scroll.c -ldl -o "$root/hook.so"
fi
extensions="'$uuid'"
if [[ ${PIP_TEST_PART:-} == tiling ]]; then
    cp -rL "$extensions_dir/$tiling" "$XDG_DATA_HOME/gnome-shell/extensions/"
    extensions+=", '$tiling'"
elif [[ ${PIP_TEST_PART:-} == displays ]]; then
    cp -rL "$extensions_dir/$dock" "$XDG_DATA_HOME/gnome-shell/extensions/"
    extensions+=", '$dock'"
    dock_settings=(gsettings --schemadir "$XDG_DATA_HOME/gnome-shell/extensions/$dock/schemas"
        set org.gnome.shell.extensions.dash-to-dock)
    "${dock_settings[@]}" dock-fixed true
    "${dock_settings[@]}" multi-monitor true
    "${dock_settings[@]}" dock-position LEFT
    "${dock_settings[@]}" dash-max-icon-size 53
fi
gsettings set org.gnome.shell enabled-extensions "[$extensions]"
gsettings set org.gnome.shell welcome-dialog-last-shown-version "'999.0'"
gsettings set org.gnome.desktop.interface enable-animations true
gsettings set org.gnome.desktop.interface enable-hot-corners false
export PIP_TEST_MONITOR=1280x800@60
if [[ ${PIP_TEST_CHROME:-0} == 1 ]]; then
    export PIP_TEST_MONITOR=1920x1200@60
    gsettings set org.gnome.desktop.interface text-scaling-factor 1.2
fi
if ! timeout -k 3 75 dbus-run-session -- bash -eu -c '
    hook="$HOME/hook.so"
    if [[ ${PIP_TEST_NO_HOOK:-0} == 1 ]]; then hook=""; fi
    monitors=(--virtual-monitor "$PIP_TEST_MONITOR" --force-animations)
    if [[ ${PIP_TEST_PART:-} == displays ]]; then
        monitors=(--virtual-monitor 3840x2160@60 --virtual-monitor 1920x1200@60)
        if [[ ${PIP_TEST_MOTION:-on} == off ]]; then
            gsettings set org.gnome.desktop.interface enable-animations false
        else
            monitors+=(--force-animations)
        fi
    fi
    LD_PRELOAD="$hook" gnome-shell --wayland --headless --no-x11 \
        "${monitors[@]}" --wayland-display "$WAYLAND_DISPLAY" &
    shell=$!
    trap "kill $shell 2>/dev/null || true; wait $shell || true" EXIT
    until [[ -e "$HOME/result" ]]; do
        kill -0 "$shell"
        sleep 0.1
    done
    grep -qx PASS "$HOME/result"
' > "$root/shell.log" 2>&1; then
    cat "$root/shell.log"
    exit 1
fi
grep 'PiP test ' "$root/shell.log"
# Dash to Dock rebuilds its actors on each monitor change. This allocation
# warning occurs even with PiP Corner disabled. Keep it visible in the log.
checked="$root/shell.log"
if [[ ${PIP_TEST_PART:-} == displays ]]; then
    warning="Clutter-WARNING .*Can't update stage views actor unnamed \[ClutterActor\] is on because it needs an allocation"
    grep -m1 "$warning" "$root/shell.log" || true
    checked="$root/checked.log"
    grep -v "$warning" "$root/shell.log" > "$checked"
fi
if grep -E 'JS ERROR|[[:alnum:]]+-CRITICAL|Clutter-WARNING' "$checked"; then
    cat "$root/shell.log" >&2
    exit 1
fi
