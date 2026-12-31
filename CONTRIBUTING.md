[PiP Corner](README.md) / Development

# Build and test

Run commands from the project root. The installer needs Bash, GNOME Shell, `glib-compile-schemas` and `msgfmt`. The [native helper](docs/plain-scroll.md) is optional.

```sh
./install.sh --pack   # build the release ZIP without installing it
./install.sh          # install a separate copy for the current user
```

Sign out and back in to load a local installation. Keep the checkout outside the extensions folder. Shell holds the compiled settings schema open, so the installer replaces the whole directory.

## Tests

```sh
gjs -m tests/placement.js    # geometry only
./tests/all.sh               # standard groups, two at a time
./tests/playground.sh        # interactive session with Mutter Devkit
```

The integration tests launch a separate GNOME Shell with an isolated home, settings and D-Bus session. They use GJS, GTK 4, a C compiler and `dbus-run-session`. The suite adds Chrome and Tiling Assistant checks when installed. Set `PIP_TEST_JOBS=1` to run one group at a time.

| Check | Command |
| --- | --- |
| Gestures, focus and Overview | `PIP_TEST_PART=pip tests/headless.sh` |
| Player transitions and refused resizes | `PIP_TEST_PART=player tests/headless.sh` |
| Browser sizing and rounding | `PIP_TEST_PART=browser tests/headless.sh` |
| Real Chrome in a temporary profile | `PIP_TEST_CHROME=1 tests/headless.sh` |
| Tiling Assistant | `PIP_TEST_PART=tiling tests/headless.sh` |
| Virtual 4K, mixed scaling and fixed Dash to Dock | `PIP_TEST_PART=displays tests/headless.sh` |

The display test requires Dash to Dock and `gdctl`. Add `PIP_TEST_MOTION=off` to check monitor transfers without animations. For real Showtime playback, install Showtime and set `PIP_TEST_VIDEO` to a local clip’s absolute path.

Test the release ZIP with **Super + scroll** and no native helper.

```sh
./install.sh --pack
PIP_TEST_ZIP="$PWD/pip-corner@dlc4sacchi.github.io.shell-extension.zip" \
    PIP_TEST_PART=pip ./tests/headless.sh
```

## Where to make changes

[extension.js](extension.js) tracks each normal window from map to close. The optional `pip` record appears when a title, class or user selection makes the window eligible. Fullscreen, tiling and size limits can suspend it.

- `_setActive()` handles entry and exit, including scroll listeners and window attributes.
- `_unwatchWindow()` removes PiP eligibility. `_forgetWindow()` releases the window entirely on close or disable.
- [placement.js](placement.js) computes geometry. [aspect.js](aspect.js) applies client constraints and handles app requests.
- [motion.js](motion.js) owns animations and their cleanup. [overview.js](overview.js) isolates private Shell APIs. Check the [Overview tests](tests/shell/overview.js) when porting to a new Shell version.

On GNOME 51, a GTK player can expose a stateful window action named `aspect-ratio`. Its double value is width divided by height, or zero for an unconstrained window. To enter PiP in place, change the window title to `Picture-in-Picture`. See the [test player](tests/window.js).

## Demo credits

The GIF and video are silent recordings of PiP Corner 1.0.1 on GNOME Shell 51.2. Two GTK test windows display illustrations created with Google Flow. The shortcut labels belong to the demonstration.

The [previous walkthrough](https://github.com/dlc4sacchi/pip-corner/blob/v1.0.1/docs/walkthrough.mp4) includes the GNOME Documentation Team’s [dual-monitor demo](https://gitlab.gnome.org/GNOME/gnome-user-docs/-/blob/master/gnome-help/C/figures/display-dual-monitors.webm) and remains available under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
