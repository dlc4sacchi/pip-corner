[PiP Corner](../README.md) / Settings

# Set up your player

Open **Extensions → PiP Corner → Settings** or run `gnome-extensions prefs pip-corner@dlc4sacchi.github.io`.

## Browser PiP

Start a video in Chrome or Firefox and use the browser’s picture-in-picture button. You can leave **Automatic PiP** empty.

![Browser PiP settings with both size switches off and a 12 px corner radius](browser-pip.png)

| To… | Choose… |
| --- | --- |
| Let the browser pick the size | Leave both size switches off. |
| Start at a fixed width | Turn on **Use Custom Width** and enter a width in pixels. |
| Reuse your last resize | Turn on **Remember Last Size**. The first video uses your starting width. |
| Adjust rounding on Wayland | Turn on **Round Browser PiP Corners** and set **Corner Radius**. |

Changing the starting width or toggling either size switch resets the saved width. Height follows the video. The browser and the available screen space can limit the result.

## Desktop players

**Bioscope** has its own PiP button and width setting. For another player, open **Automatic PiP → Add an App** and choose it. Shrink the window to enter PiP. Enlarge it again to leave.

By default, the window must fit within 35% of **both** the usable width and height of the monitor. It leaves PiP when either dimension exceeds 40%. The five-point gap keeps the window from switching modes repeatedly. The percentage controls when PiP starts. The app keeps the size you gave it.

## General

- **Corner** sets where the first window opens. **Offset** sets its distance from the edges. Dragging saves a new corner. If all four corners are occupied, the fifth player shares the starting corner.
- **Never in Focus** returns keyboard input to your previous window after you release a PiP control. Turn it off to use keyboard shortcuts in the player.
- **Always on Top** and **Always Visible on All Workspaces** start on. **Do Not Show in Overview** hides PiP from previews and thumbnails.
- **Lock Aspect Ratio** keeps the opening proportions during a resize on GNOME 51. Earlier versions adjust on release. To change proportions, turn the lock off, resize and turn it back on.

## If something looks wrong

| Symptom | What to check |
| --- | --- |
| Scrolling changes the volume | Hold **Super** over the video, or install [plain scrolling](plain-scroll.md). |
| The window stays put | Leave fullscreen, maximized or tiled mode. Disable any other PiP manager. |
| A browser pop-up goes undetected | Try the browser’s video PiP control. Some sites use Document PiP, which looks like an ordinary window. |
| A video still has black bars | Fit the player to the video before shrinking it. Resizing cannot remove bars encoded in the video. |

## Upgrading from Auto PiP Manager (Never Focus)

Skip this for ordinary PiP Corner updates. To copy the old preferences **over your current PiP Corner settings**, first disable the old extension, then run

```sh
dconf dump /org/gnome/shell/extensions/auto-pip-manager-never-focus/ | dconf load /org/gnome/shell/extensions/pip-corner/
```

Check your settings in PiP Corner before uninstalling `auto-pip-manager-never-focus@saint.local`. If you installed the old scroll helper, see [migrating the helper](plain-scroll.md#older-installations).

## Uninstall

[Remove the optional helper](plain-scroll.md#remove-the-helper) first if you installed it. Then run

```sh
gnome-extensions uninstall pip-corner@dlc4sacchi.github.io
```
