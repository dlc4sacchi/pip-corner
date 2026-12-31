<p align="center"><img src="icon.svg" width="72" alt=""></p>
<h1 align="center">PiP Corner</h1>
<p align="center">Keep your video in view and your keyboard focus where you left it.</p>
<p align="center"><a href="https://github.com/dlc4sacchi/pip-corner/releases/latest/download/pip-corner%40dlc4sacchi.github.io.shell-extension.zip"><b>Download for GNOME 49–51</b></a> · <a href="https://raw.githubusercontent.com/dlc4sacchi/pip-corner/main/docs/walkthrough.mp4">Download demo (MP4, 19s)</a> · <a href="README.ru.md">Русский</a></p>

![The sailboat window moves between free corners with Super + scroll, skipping the lighthouse.](docs/corners.gif)

## Install

[Download the ZIP](https://github.com/dlc4sacchi/pip-corner/releases/latest/download/pip-corner%40dlc4sacchi.github.io.shell-extension.zip) and run this in the download folder. Use the same command to update.

```sh
gnome-extensions install --force pip-corner@dlc4sacchi.github.io.shell-extension.zip
```

Sign out and back in. Open **Extensions**, turn off any other PiP manager and enable **PiP Corner**.

## Move a video

Open picture-in-picture in your browser, then point at the floating video.

- Hold **Super** (the Windows key) and **scroll down** to move clockwise or **up** to go back. A two-finger swipe works too.
- **Drag and release** to save a new starting corner. Scrolling leaves that choice alone.
- **Open a second PiP window** and it takes the next free corner on the same monitor.

Prefer scrolling without Super on Wayland? The [optional C helper](docs/plain-scroll.md) adds that gesture. The ZIP works on its own.

## Make it yours

Open **Extensions → PiP Corner → Settings**. Under **Browser PiP**, choose a starting width, remember your last resize, or adjust the corner radius. For a desktop player, choose **Automatic PiP → Add an App** and shrink its window.

[Settings and troubleshooting](docs/guide.md) · [Build and test](CONTRIBUTING.md) · [Releases](https://github.com/dlc4sacchi/pip-corner/releases)

## Credits

PiP Corner is independently maintained. It builds on Leonid Nasedkin’s [Auto PiP Manager](https://github.com/EvilX/nextpinp) and preserves the history of Rafał Dzięgiel’s [PiP on Top](https://github.com/Rafostar/gnome-shell-extension-pip-on-top). [GPLv3](LICENSE)
