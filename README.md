<p align="center"><img src="icon.svg" width="92" alt=""></p>
<h1 align="center">PiP Corner</h1>
<p align="center">Keep a video in view while you type. Scroll to move it out of the way.</p>
<p align="center"><b>GNOME Shell 49–51</b> · <a href="#installation">Install</a> · <a href="docs/walkthrough.mp4">Watch the demo</a> · <a href="README.ru.md">Русский</a></p>

![A PiP window slides between the four corners, snaps after a drag and fades out in Overview](docs/corners.webp)

## Moving PiP

| Over the PiP window | What happens |
| --- | --- |
| Scroll down | Move clockwise. From the bottom right, the next stop is the bottom left. |
| Scroll up | Move counterclockwise. Reverse during a slide to go back. |
| Drag and release | Snap to a free corner and remember it for next time. |
| Swipe vertically on a touchpad | Move to the next free corner once per gesture. |

If another PiP already occupies your starting corner, the new window takes
the next free corner clockwise on that monitor. Dragging uses the same rule
from the nearest corner. Scrolling skips occupied corners in either direction.
With all four corners taken, a fifth window shares the starting corner.

On Wayland, hold **Super** while scrolling or [install plain scrolling](#optional-plain-scrolling-on-wayland).
Scrolling leaves your starting corner unchanged. Adjust the corner and offset
in **General** to move an open player immediately. Slides follow the display
frame clock and respect GNOME’s animation and reduced motion settings.

**Never in Focus** returns keyboard input to the last suitable window on the
current workspace. When you press a PiP control or drag a resize handle,
focus returns after you release the button. If there is no other window,
the extension clears keyboard focus.

**Always on Top** and **Always Visible on All Workspaces** are on by default.
Enable **Do Not Show in Overview** to fade PiP out as you enter Overview and
back in as you leave. The fade follows your gesture in either direction.
PiP stays out of workspace previews and thumbnails.

## Browser PiP

Open **Browser PiP** in preferences to set the starting size and appearance.

- **Use Custom Width** starts new windows at the width you choose, initially
  480 pixels. Leave it off to use the browser’s size.
- **Remember Last Size** reuses the width of the last browser PiP you resized
  by hand. Until you resize one, the starting width applies. Changing that
  width or turning either switch on or off clears the remembered size.
- **Round Browser PiP Corners** is on by default on Wayland. Adjust **Corner
  Radius** from 1 to 100 pixels. The default is 12. Turning rounding off
  keeps your radius for next time.

Both size switches start off. The height follows each new video’s proportions.
The window must fit the monitor’s work area and the browser’s size limits.
Bioscope keeps its own width setting. Apps selected for **Automatic PiP**
keep the size you gave them and their own corners.

## Video shape

**Lock Aspect Ratio** in **General** is on by default. It keeps each PiP
window in proportion as you resize it. Browser PiP uses its opening proportions.
For an app such as Showtime, start with the video filling the player before
shrinking it into PiP. GNOME 51 applies the lock during the drag. Earlier
versions adjust on release.

The lock prevents new black bars caused by resizing. It cannot remove bars
encoded in a video or override an app’s size limits. If the video changes
shape, turn the lock off, resize to fit, then turn it back on.

On GNOME 51, a GTK app can ask for a shape itself. Its normal window then keeps
that shape while you drag an edge, and glides to the next one when the video changes.
Tiled, maximized and fullscreen windows are left alone. To support this, add a
stateful window action called `aspect-ratio` that holds width divided by height as
a double, or `0` for any shape. An app can also turn its open window into PiP by
changing the title to `Picture-in-Picture`.

## Automatic PiP for selected apps

1. Open **Automatic PiP → Add an App** and search for an installed app.
2. Shrink its window to **35% or less** of both the usable width and height of the monitor.
3. Enlarge either dimension past **40%** to leave PiP. The gap prevents flicker as you resize.

The list starts empty. This percentage controls when PiP starts. You can set
the limit from 15% to 75% and remove an app to stop managing its windows.
Changes apply to open windows.

Browser PiP works independently of the list, in every language Chrome or Firefox
has a name for it. Windows that a page opens with Document Picture-in-Picture look
like any other browser window and aren't recognized.

<p align="center"><img src="docs/automatic-pip.png" width="520" alt="Automatic PiP preferences with a 35% limit, Video Player and Test Player"></p>

Maximizing or going fullscreen suspends PiP. The extension restores the
pinning and workspace flags it changed. Your app controls playback, window
content and minimum window size.

## Installation

On GNOME Shell 49–51, download the **.shell-extension.zip** asset from the
[latest release](https://github.com/dlc4sacchi/pip-corner/releases/latest).
Run this in the download folder.

```sh
gnome-extensions install pip-corner@dlc4sacchi.github.io.shell-extension.zip
```

The ZIP uses **Super + scroll** on Wayland. For plain scrolling or a source
install, you need Bash, `glib-compile-schemas` and `msgfmt` (gettext).

```sh
git clone https://github.com/dlc4sacchi/pip-corner.git
cd pip-corner
./install.sh
```

Log out and back in. Disable any other PiP manager, then enable this extension
and open its preferences.

```sh
gnome-extensions enable pip-corner@dlc4sacchi.github.io
gnome-extensions prefs pip-corner@dlc4sacchi.github.io
```

### Coming from Auto PiP Manager (Never Focus)

PiP Corner has a new extension ID. Copy your settings, then remove the old version.

```sh
dconf dump /org/gnome/shell/extensions/auto-pip-manager-never-focus/ | dconf load /org/gnome/shell/extensions/pip-corner/
gnome-extensions uninstall auto-pip-manager-never-focus@saint.local
```

If you use plain scrolling, delete its old files before you run the installer
with `--plain-scroll`.

```sh
rm "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/org.gnome.Shell@user.service.d/pip-early-scroll.conf"
rm -r "$HOME/.local/lib/auto-pip-manager-never-focus"
```

## Optional plain scrolling on Wayland

To scroll without holding Super, run `./install.sh --plain-scroll` from the
cloned folder. This option requires a C compiler and a systemd user
session. It builds [early-scroll.c](early-scroll.c) and adds a user service
override that loads it into GNOME Shell via `LD_PRELOAD`. The hook lets Shell
handle scrolling over PiP before the app receives it. Log out and back in to
load it. If you already set `LD_PRELOAD` for Shell, check your overrides first.

To return to Super + scroll, remove the override and log out and back in. Do this
too if you uninstall the extension, which leaves these files in place.

```sh
rm "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/org.gnome.Shell@user.service.d/pip-early-scroll.conf"
rm -r "$HOME/.local/lib/pip-corner"
systemctl --user daemon-reload
```

## Development and testing

Don't link your checkout into the extensions folder. GNOME Shell keeps the settings
schema open and crashes if a build rewrites it. Run `./install.sh` again to install
your changes as a separate copy, then log out and back in.

### Window lifecycle

`extension.js` keeps one record per normal window. It watches for title and
aspect ratio changes even when the window is outside PiP. The record's
`pip` field has three possible states.

| State | Example | What stays attached |
| --- | --- | --- |
| Absent | Ordinary app window | Window signals and any app-requested aspect ratio |
| Eligible, inactive | Fullscreen player or selected app above the size limit | PiP detection and sizing rules |
| Active | Floating browser PiP | Corner placement, focus handling and the selected visual effects |

`_setActive()` handles both entry and exit. `_unwatchWindow()` removes PiP
eligibility. `_forgetWindow()` releases the window entirely on close or disable.
Only the last active PiP disconnects the scroll handler.

Keep geometry calculations in [placement.js](placement.js), client size
constraints in [aspect.js](aspect.js), and animation cleanup in
[motion.js](motion.js). When porting to a new Shell version, check the
workspace and thumbnail methods in [overview.js](overview.js) and run the
[Overview tests](tests/shell/overview.js) as part of the PiP suite.

### Running tests

Build and test the standalone ZIP without compiling the optional scroll helper.
The pack command writes the ZIP in the checkout and leaves your installation alone.

```sh
./install.sh --pack
PIP_TEST_ZIP="$PWD/pip-corner@dlc4sacchi.github.io.shell-extension.zip" \
    PIP_TEST_PART=pip ./tests/headless.sh
```

The headless tests run a separate GNOME Shell with a virtual 1280×800 monitor,
temporary home, isolated D-Bus session, GTK test windows and virtual input.
They require GNOME Shell, GJS, GTK 4, a C compiler, gettext and dbus-run-session.
The tests sample painted window positions, visibility and opacity, and exercise
focus, gestures, drag snapping, the app picker, preferences and cleanup.
They also sample all four painted corners and check window proportions during
edge and corner resizes.
If Showtime and the GNOME Help sample video are available, the tests also check
playback during PiP transitions and fullscreen restoration. Set `PIP_TEST_VIDEO`
to an absolute video path to use a different local clip.

```sh
./tests/all.sh        # standard groups, two at a time
./tests/headless.sh   # one full run with its log
```

For a focused check, set `PIP_TEST_PART` to `pip`, `player`, `browser` or
`tiling` when running `./tests/headless.sh`. Geometry tests also run on their
own with `gjs -m tests/placement.js`.

If [Tiling Assistant](https://extensions.gnome.org/extension/3733/tiling-assistant/) is
installed, `./tests/all.sh` also checks that both extensions work together.

With Dash to Dock installed in your user account and `gdctl` available, run
`PIP_TEST_PART=displays ./tests/headless.sh` to test a virtual 4K display at
100%, 150%, 200% and 125% alongside a 1920×1200 display at 100%. This also
checks a fixed dock and moving PiP windows between monitors. Add
`PIP_TEST_MOTION=off` to repeat without animations.

Run `PIP_TEST_CHROME=1 ./tests/headless.sh` for the Chrome resize regression
test. It uses `google-chrome` with a disposable profile and a 1920×1200 virtual
monitor. It briefly pauses the test browser after each press to exercise a
delayed Wayland resize request. The test checks that edge and corner drags
leave the maximized or fullscreen browser window in place and restore focus.
It also checks the opening width and reopens PiP after a manual resize.

To try the same extension in a visible nested Shell, run `./tests/playground.sh`
from a Wayland session with Mutter Devkit installed. Click **Open PiP** for a
dedicated PiP window. To test the app list, use the gear button to add **Test
Player** under **Automatic PiP**, then click **Open Test Player** and **Shrink**.
**Play Video** opens the local clip in Showtime when available. The playground
uses separate settings that are discarded when the session closes.

## Credits

PiP Corner is a fork of Leonid Nasedkin’s [Auto PiP Manager](https://github.com/EvilX/nextpinp) and was called Auto PiP Manager (Never Focus). See [LICENSE](LICENSE).
This repository began as a fork of Rafał Dzięgiel’s [PiP on Top](https://github.com/Rafostar/gnome-shell-extension-pip-on-top),
which you can still find in the history.
The [walkthrough](docs/walkthrough.mp4) combines two GNOME Shell recordings.
It includes an excerpt of the GNOME Documentation Team’s
[dual-monitor demo](https://gitlab.gnome.org/GNOME/gnome-user-docs/-/blob/master/gnome-help/C/figures/display-dual-monitors.webm)
in Showtime. The walkthrough is shared under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
