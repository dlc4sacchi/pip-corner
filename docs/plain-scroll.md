[PiP Corner](../README.md) / Wayland

# Scroll without Super

**Super + scroll** works with the release ZIP. If that suits you, you’re done.

For plain scrolling, PiP Corner includes an optional [C helper](../early-scroll.c). On Wayland, an app can receive an ordinary scroll before a Shell extension sees it. The helper lets PiP Corner handle the gesture first. When no PiP scroll handler is connected, the event passes through.

The helper runs **inside GNOME Shell**. It uses `LD_PRELOAD` and depends on Mutter’s input handling, which can change across GNOME releases. It’s separate from the ZIP and stays loaded until you sign out, even if you disable the extension.

## Install

You need a systemd user session, Git, Bash, a C compiler, `glib-compile-schemas` and `msgfmt`. Check `systemctl --user cat org.gnome.Shell@user.service` first. If you already use another `LD_PRELOAD` override for Shell, keep using Super until you’ve checked for conflicts.

```sh
git clone --branch v1.0.1 https://github.com/dlc4sacchi/pip-corner.git
cd pip-corner
./install.sh --plain-scroll
```

This installs **both** the extension and the helper for your account. Sign out and back in, enable PiP Corner and scroll over a video. A vertical two-finger swipe should move it one corner.

## Remove the helper

Check that `pip-early-scroll.conf` belongs to PiP Corner before removing it. The standard installation adds just these two files.

```sh
rm -- "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/org.gnome.Shell@user.service.d/pip-early-scroll.conf"
rm -- "$HOME/.local/lib/pip-corner/early-scroll.so"
systemctl --user daemon-reload
```

Sign out and back in. The extension still works with **Super + scroll**. Reinstalling the ZIP alone leaves these files in place.

## Older installations

If the override points to `%h/.local/lib/auto-pip-manager-never-focus/early-scroll.so`, use that older directory name in the second removal command. To migrate, remove the old helper and run the [installer](#install) before signing out. The installer leaves an existing custom override alone.
