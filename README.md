<p align="center"><img src="icon.svg" width="72" alt=""></p>
<h1 align="center">PiP Corner</h1>
<p align="center">Keeps picture-in-picture windows on top, even on Wayland.<br>Works with Firefox, Chrome and <a href="https://github.com/dlc4sacchi/bioscope">Bioscope</a>.</p>
<p align="center"><a href="https://github.com/dlc4sacchi/pip-corner/releases/latest/download/pip-corner%40dlc4sacchi.github.io.shell-extension.zip"><b>Download ZIP for GNOME 49–51</b></a> · <a href="https://raw.githubusercontent.com/dlc4sacchi/pip-corner/main/docs/walkthrough.mp4">Download demo (MP4, 19s)</a></p>

![The sailboat window moves between free corners with Super + scroll, skipping the lighthouse.](docs/corners.gif)

## Install

To install or update, run this in the folder where you saved the ZIP.

```sh
gnome-extensions install --force pip-corner@dlc4sacchi.github.io.shell-extension.zip
```

Sign out and back in. Open **Extensions**, turn off any other PiP manager and enable **PiP Corner**.

## Move a video

Point at the floating video.

- Hold **Super** (the Windows key) and **scroll down** to move clockwise or **up** to go back. On a touchpad, scroll with two fingers.
- **Drag** the video to save a new starting corner. Scrolling won’t change it.
- A second PiP window takes the next free corner on the same monitor.

To scroll without Super on Wayland, install the [optional C helper](docs/plain-scroll.md).

## Settings

Open **Extensions → PiP Corner → Settings**. Under **Browser PiP**, choose a starting width, remember the last size or adjust the corner radius.

Bioscope has its own PiP button. For other players, choose **Automatic PiP → Add an App**, then shrink the player window.

[Troubleshooting](docs/guide.md#if-something-looks-wrong) · [Report a problem](https://github.com/dlc4sacchi/pip-corner/issues/new?template=bug.yml) · [Build and test](CONTRIBUTING.md) · [Releases](https://github.com/dlc4sacchi/pip-corner/releases)

## Credits

PiP Corner is independently maintained. It builds on Leonid Nasedkin’s [Auto PiP Manager](https://github.com/EvilX/nextpinp). [GPLv3](LICENSE)
