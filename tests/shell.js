// Runs only in the temporary installation created by headless.sh.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { Workspace } from 'resource:///org/gnome/shell/ui/workspace.js';
import { WorkspaceThumbnail } from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Manager from './manager.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function delay(ms) {
    return new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));
}

async function until(predicate, message) {
    for (let i = 0; i < 260; i++) {
        if (predicate())
            return;
        await delay(25);
    }
    throw new Error(message);
}

async function launch(title, id) {
    Gio.Subprocess.new(['gjs', '-m', GLib.get_home_dir() + '/window.js', title, id], Gio.SubprocessFlags.NONE);
    const find = () => global.get_window_actors().map(actor => actor.get_meta_window())
        .find(window => window.get_title() === title);
    await until(find, 'Missing window ' + title);
    await delay(400);
    return find();
}

function checkCorner(window, corner, offset = 20) {
    const frame = window.get_frame_rect();
    const area = window.get_work_area_current_monitor();
    const x = area.x + (corner.endsWith('left') ? offset : area.width - frame.width - offset);
    const y = area.y + (corner.startsWith('top') ? offset : area.height - frame.height - offset);
    assert(frame.x === x && frame.y === y,
        `${corner} expected ${x},${y} got ${frame.x},${frame.y}`);
}

async function checkSlide(window, action, corner, offset = 20) {
    const actor = window.get_compositor_private();
    const frames = [];
    const sample = global.stage.connect('after-paint', () => {
        frames.push([actor.x, actor.y, actor.get_paint_opacity(), actor.mapped]);
    });
    try {
        action();
        await delay(550);
    } finally {
        global.stage.disconnect(sample);
    }
    checkCorner(window, corner, offset);
    assert(frames.length > 0 && frames.every(([, , opacity, visible]) => visible && opacity === 255),
        'Invisible frame');
    const axis = frames[0][0] === frames.at(-1)[0] ? 1 : 0;
    const sign = Math.sign(frames.at(-1)[axis] - frames[0][axis]);
    const deltas = frames.slice(1).map((frame, i) => (frame[axis] - frames[i][axis]) * sign);
    assert(deltas.every(delta => delta >= 0), 'Reversed during animation ' + JSON.stringify(frames));
    const count = deltas.filter(delta => delta > 0).length;
    assert(count >= 5, 'Too few distinct frames ' + JSON.stringify(frames));
    console.log('PiP test passed', window.get_title(), corner, count, 'steps');
}

function checkRatio(window, ratio) {
    const { width, height } = window.get_frame_rect();
    assert(Math.abs(width - height * ratio) <= Math.max(1, ratio) * 0.6,
        `Expected aspect ratio ${ratio}, got ${width}×${height}`);
}

async function checkCorners(window, rounded, inset = 0) {
    const shot = new Shell.Screenshot();
    const frame = window.get_frame_rect();
    const pixel = async (x, y) => {
        const [color] = await shot.pick_color(frame.x + x, frame.y + y);
        return color.to_string();
    };
    const center = await pixel(80, 80);
    for (const x of [inset, frame.width - 1 - inset]) {
        assert(await pixel(x, 40) === center, 'Mask clipped a vertical edge');
        for (const y of [inset, frame.height - 1 - inset]) {
            assert((await pixel(x, y) !== center) === rounded, 'Incorrect corner mask');
            assert(await pixel(40, y) === center, 'Mask clipped a horizontal edge');
        }
    }
}

async function playbackPosition() {
    const result = await Gio.DBus.session.call('org.mpris.MediaPlayer2.org.gnome.Showtime',
        '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
        null, Gio.DBusCallFlags.NONE, 1500, null);
    return result.deepUnpack()[0].deepUnpack();
}

function createInput() {
    const seat = global.stage.get_context().get_backend().get_default_seat();
    return {
        pointer: seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE),
        keyboard: seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE),
        now: GLib.get_monotonic_time,
    };
}

// Exercise the real Wayland client-side edge handles in a disposable profile.
async function checkChrome(manager) {
    const home = GLib.get_home_dir();
    const video = GLib.getenv('PIP_TEST_VIDEO') ??
        '/usr/share/help/C/gnome-help/figures/display-dual-monitors.webm';
    const uri = GLib.filename_to_uri(video, null);
    GLib.file_set_contents(home + '/test.html', `<!doctype html>
        <video muted autoplay loop src="${uri}"></video>
        <script>
            const video = document.querySelector('video');
            video.onplaying = () => document.title = 'Playing';
            window.onclick = () => document.pictureInPictureElement
                ? document.exitPictureInPicture() : video.requestPictureInPicture();
        </script>`);
    const chrome = Gio.Subprocess.new(['google-chrome', '--user-data-dir=' + home + '/chrome',
        '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
        '--disable-sync', '--ozone-platform=wayland', '--disable-gpu', '--password-store=basic',
        '--start-maximized', GLib.filename_to_uri(home + '/test.html', null)], Gio.SubprocessFlags.NONE);
    try {
        const { pointer, now } = manager._input;
        const button = state => pointer.notify_button(now(), 1, state);
        await until(() => global.display.focus_window?.get_title()?.startsWith('Playing'),
            'Chrome did not start playback');
        const browser = global.display.focus_window;
        assert(browser.maximized_horizontally && browser.maximized_vertically, 'Chrome not maximized');
        assert(!manager._windows.has(browser), 'Main browser tracked as PiP');
        await delay(600);
        const toggle = async () => {
            pointer.notify_absolute_motion(now(), 620, 400);
            await delay(100);
            button(Clutter.ButtonState.PRESSED);
            await delay(60);
            button(Clutter.ButtonState.RELEASED);
        };
        manager._settings.set_boolean('custom-width', true);
        manager._settings.set_int('default-width', 520);
        manager._settings.set_boolean('remember-size', true);
        await toggle();
        await until(() => manager._windows.size === 1, 'No Chrome PiP');
        const [pip] = manager._windows.keys();
        await delay(600);
        const opened = pip.get_frame_rect();
        assert(opened.width === 520, `Chrome opened at ${opened.width}×${opened.height} instead of 520px wide`);
        for (const fullscreen of [false, true]) {
            if (fullscreen) {
                browser.make_fullscreen();
                await delay(800);
            }
            const original = browser.get_frame_rect();
            const changes = [];
            const signal = browser.connect('size-changed', () => changes.push(browser.get_frame_rect()));
            for (const [x, y, dx, dy] of [[2, 2, -105, -80], [2, 90, 55, 0], [120, 2, 0, 30]]) {
                const start = pip.get_frame_rect();
                pointer.notify_absolute_motion(now(), start.x + x, start.y + y);
                await delay(120);
                // Delay only this test client so a redraw reliably falls between
                // the button press and Chrome's request for a compositor grab.
                chrome.send_signal(19); // SIGSTOP
                try {
                    button(Clutter.ButtonState.PRESSED);
                    await delay(80);
                } finally {
                    chrome.send_signal(18); // SIGCONT
                }
                await until(() => manager._grabbedWindow === pip, 'Chrome resize did not start');
                pointer.notify_absolute_motion(now(), start.x + x + dx, start.y + y + dy);
                await delay(180);
                button(Clutter.ButtonState.RELEASED);
                await delay(550);
                const end = pip.get_frame_rect();
                assert(Math.abs(end.width - start.width) + Math.abs(end.height - start.height) > 10,
                    'Chrome PiP did not resize');
                assert(manager._settings.get_int('last-width') === end.width,
                    `Remembered ${manager._settings.get_int('last-width')} instead of Chrome width ${end.width}`);
                assert(changes.length === 0 && original.equal(browser.get_frame_rect()) &&
                    browser.is_fullscreen() === fullscreen, 'Resizing PiP disturbed the main Chrome window');
                assert(global.display.focus_window === browser, 'Chrome focus not restored after release');
            }
            browser.disconnect(signal);
            console.log('PiP test passed Chrome edge and corner grabs, fullscreen', fullscreen);
        }
        const saved = pip.get_frame_rect().width;
        await toggle();
        await until(() => !manager._windows.size, 'Chrome PiP did not close');
        await delay(400);
        await toggle();
        await until(() => manager._windows.size === 1, 'Chrome PiP did not reopen');
        await delay(650);
        const [reopened] = manager._windows.keys();
        assert(reopened.get_frame_rect().width === saved, 'Chrome did not reopen at the saved width');
        console.log('PiP test passed Chrome starting and remembered widths', opened.width, saved);
    } finally {
        chrome.send_signal(15);
        await new Promise(resolve => chrome.wait_async(null, resolve));
    }
}

export default class TestManager extends Manager {
    enable() {
        super.enable();
        GLib.idle_add_once(GLib.PRIORITY_DEFAULT, async () => {
            try {
                await this.runTests();
                GLib.file_set_contents(GLib.get_home_dir() + '/result', 'PASS');
            } catch (error) {
                this._showtime?.force_exit();
                console.error(error);
                GLib.file_set_contents(GLib.get_home_dir() + '/result', 'FAIL');
            }
        });
    }

    // Super + middle button starts a real Mutter resize, even on an undecorated client.
    // Returns every committed size, including mid-grab.
    async resizeDrag(window, edge, dx, dy) {
        const { pointer, keyboard, now } = this._input;
        const button = Meta.prefs_get_mouse_button_resize();
        const start = window.get_frame_rect();
        const topLeft = edge === 'top-left';
        const x = start.x + (topLeft ? 15 : edge === 'bottom' ? start.width / 2 : start.width - 15);
        const y = start.y + (topLeft ? 15 : edge === 'right' ? start.height / 2 : start.height - 15);
        pointer.notify_absolute_motion(now(), x, y);
        keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
        await delay(90);
        pointer.notify_button(now(), button, Clutter.ButtonState.PRESSED);
        await delay(90);
        const sizes = [];
        const id = window.connect('size-changed', () => {
            const { width, height } = window.get_frame_rect();
            sizes.push([width, height]);
        });
        for (let i = 1; i <= 8; i++) {
            pointer.notify_absolute_motion(now(), x + dx * i / 8, y + dy * i / 8);
            await delay(40);
        }
        assert(this._grabbedWindow === window, 'Resize grab did not start');
        pointer.notify_button(now(), button, Clutter.ButtonState.RELEASED);
        keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
        await delay(500);
        window.disconnect(id);
        assert(sizes.length >= 3, 'Too few resize steps');
        return sizes;
    }

    // An app that asks for a shape, and turns its open window into picture-in-picture
    async checkPlayer() {
        const player = await launch('Player', 'org.example.PipVideo');
        const tell = name => Gio.DBusActionGroup.get(Gio.DBus.session, player.get_gtk_unique_bus_name(),
            player.get_gtk_window_object_path()).activate_action(name, null);
        player.move_frame(true, 300, 250);
        await delay(300);
        assert(!player.is_above(), 'A normal window was treated as PiP');
        if (Meta.ExternalConstraintInfo?.prototype.set_rect) {
            const sizes = await this.resizeDrag(player, 'right', 96, 0);
            assert(sizes.every(([w, h]) => Math.abs(h - w * 9 / 16) <= 0.6),
                'Requested shape was lost ' + JSON.stringify(sizes));
            tell('free');
            await delay(200);
            const { height } = player.get_frame_rect();
            await this.resizeDrag(player, 'right', 64, 0);
            assert(player.get_frame_rect().height === height, 'Shape kept without a request');
            tell('shaped');
            await delay(200);
        }
        await this.checkShape(player, tell);
        tell('normal');
        await delay(700);
        const home = player.get_frame_rect();
        for (let i = 0; i < 3; i++) {
            tell('small');
            await delay(700);
            assert(player.get_frame_rect().width === 240, 'Shrinking was undone');
            tell('normal');
            await delay(400);
            assert(home.equal(player.get_frame_rect()), 'Growing back was undone');
        }
        // The app asks for 320×180 again, but the window was larger.
        tell('free');
        await delay(200);
        player.move_resize_frame(true, home.x, home.y, 400, 225);
        await delay(300);
        const larger = player.get_frame_rect();
        tell('small');
        await delay(700);
        tell('normal');
        await delay(700);
        assert(larger.equal(player.get_frame_rect()), 'Did not get its size back');
        tell('shaped');
        await delay(500);
        tell('square');
        await delay(900);
        const square = player.get_frame_rect();
        for (let i = 0; i < 2; i++) {
            tell('small');
            await delay(700);
            tell('normal');
            await delay(1200);
        }
        const returned = player.get_frame_rect();
        assert(Math.abs(returned.x - square.x) <= 2 && Math.abs(returned.y - square.y) <= 2,
            `Moved from ${square.x},${square.y} to ${returned.x},${returned.y}`);
        tell('shaped');
        await delay(900);
        tell('small');
        await delay(900);
        assert(player.get_frame_rect().width === 240, `PiP has the wrong size ${player.get_frame_rect().width}×${player.get_frame_rect().height}, before ${home.width}×${home.height}`);
        checkCorner(player, 'top-left');
        assert(player.is_above() && player.is_on_all_workspaces(), 'New title did not make it PiP');
        // The lock screen turns extensions off and on again.
        this.disable();
        assert(!player.is_above(), 'Disabling left PiP above');
        super.enable();
        await delay(300);
        assert(player.is_above(), 'PiP lost after enabling again');
        tell('normal');
        await delay(500);
        assert(player.get_frame_rect().width === 320, 'Window did not grow back');
        assert(!player.is_above() && !player.is_on_all_workspaces(), 'PiP attributes stayed');
        player.delete(global.get_current_time());
        await until(() => !this._tracked.has(player), 'Closed window still tracked');
        console.log('PiP test passed requested shape, PiP by title and back');
    }

    // Tiling Assistant decides about the windows it has placed
    async checkTiling() {
        const tiling = Main.extensionManager.lookup('tiling-assistant@leleat-on-github');
        await until(() => tiling.state === 1, 'Tiling Assistant did not start');
        const load = name => import(tiling.dir.resolve_relative_path(`src/extension/${name}.js`).get_uri());
        const { TilingWindowManager } = await load('tilingWindowManager');
        const { Rect } = await load('utility');
        const area = global.workspace_manager.get_active_workspace().get_work_area_for_monitor(0);
        const quarter = new Rect(area.x, area.y, area.width / 2, area.height / 2);
        const tile = async (window, rect = quarter) => {
            await TilingWindowManager.tile(window, rect, { openTilingPopup: false });
            await delay(700);
            assert(window.tiledRect, 'Not tiled');
        };
        const untile = async window => {
            TilingWindowManager.untile(window);
            await delay(1000);
            assert(!window.tiledRect, 'Still tiled');
        };
        const checkTile = (window, message) => {
            const { x, y, width, height } = window.get_frame_rect();
            assert(x === quarter.x && y === quarter.y && width === quarter.width && height === quarter.height,
                `${message} ${x},${y} ${width}×${height}`);
        };

        const other = await launch('Normal', 'org.example.PipTest');
        this._settings.set_strv('auto-pip-apps', ['org.example.PipTest.desktop']);
        await delay(500);
        assert(other.is_on_all_workspaces(), 'Small window did not become PiP');
        await tile(other);
        this._settings.set_int('auto-pip-size', 15);
        await untile(other);
        assert(!other.is_on_all_workspaces(), 'Too large for PiP but still on all workspaces');
        this._settings.reset('auto-pip-size');
        this._settings.reset('auto-pip-apps');

        const player = await launch('Player', 'org.example.PipVideo');
        const tell = name => Gio.DBusActionGroup.get(Gio.DBus.session, player.get_gtk_unique_bus_name(),
            player.get_gtk_window_object_path()).activate_action(name, null);
        player.move_frame(true, 400, 300);
        await delay(300);
        await tile(player);
        checkTile(player, 'Player left its tile');
        tell('square');
        await delay(700);
        checkTile(player, 'A new shape changed the tile');
        await untile(player);
        checkRatio(player, 1);
        tell('shaped');
        await delay(700);
        checkRatio(player, 16 / 9);
        console.log('PiP test passed player tiled, reshaped and untiled');

        const settings = tiling.stateObj.getSettings();
        settings.set_int('window-gap', 8);
        settings.set_boolean('maximize-with-gap', true);
        await tile(player, new Rect(area));
        const large = player.get_frame_rect();
        tell('square');
        await delay(700);
        assert(large.equal(player.get_frame_rect()), 'A new shape shrank a window maximized with gaps');
        await untile(player);
        checkRatio(player, 1);
        settings.reset('window-gap');
        settings.reset('maximize-with-gap');

        tell('small');
        await delay(700);
        await tile(player);
        tell('normal');
        await delay(700);
        assert(!player.is_on_all_workspaces(), 'Still on all workspaces after PiP ended in a tile');
        player.delete(global.get_current_time());
        console.log('PiP test passed player maximized with gaps');

        const pip = await launch('Picture-in-Picture', 'org.example.PipPlayer');
        checkCorner(pip, 'bottom-right');
        await tile(pip);
        checkTile(pip, 'PiP left its tile');
        assert(!pip.is_above(), 'Tiled window still pinned');
        pip.focus(global.get_current_time());
        await delay(300);
        assert(global.display.focus_window === pip, 'Tiled window lost focus');
        await untile(pip);
        checkCorner(pip, 'bottom-right');
        checkRatio(pip, 16 / 9);
        assert(pip.is_on_all_workspaces() && pip.is_above(), 'PiP not pinned after untiling');
        console.log('PiP test passed PiP tiled and untiled');

        const { pointer, keyboard, now } = this._input;
        const frame = pip.get_frame_rect();
        const x = frame.x + 100;
        const y = frame.y + 80;
        pointer.notify_absolute_motion(now(), x, y);
        await delay(100);
        keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
        await delay(90);
        pointer.notify_button(now(), 1, Clutter.ButtonState.PRESSED);
        await delay(90);
        for (let i = 1; i <= 20; i++) {
            pointer.notify_absolute_motion(now(), x + (2 - x) * i / 20, y + (area.y + 2 - y) * i / 20);
            await delay(40);
        }
        await delay(300);
        pointer.notify_button(now(), 1, Clutter.ButtonState.RELEASED);
        keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
        await delay(900);
        assert(pip.isTiled, 'The drag did not tile the window');
        checkTile(pip, 'PiP left its tile after a drag');
        assert(this._settings.get_string('corner') === 'bottom-right', 'Tiling changed the saved corner');
        console.log('PiP test passed PiP tiled by dragging');
    }

    // The next video has another shape
    async checkShape(player, tell) {
        const actor = player.get_compositor_private();
        const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
        const change = async (name, ratio) => {
            const from = player.get_frame_rect();
            const widths = [];
            const sizes = [];
            const paint = global.stage.connect('after-paint', () =>
                widths.push(player.get_frame_rect().width * actor.scale_x));
            const size = player.connect('size-changed', () => sizes.push(player.get_frame_rect().width));
            tell(name);
            await delay(900);
            global.stage.disconnect(paint);
            player.disconnect(size);
            const to = player.get_frame_rect();
            checkRatio(player, ratio);
            assert(sizes.length === 1, 'The app had to draw more than one size ' + sizes);
            assert(Math.abs(to.width * to.height / from.width / from.height - 1) < 0.02, 'Area changed');
            assert(middle(from).every((value, i) => Math.abs(value - middle(to)[i]) <= 1), 'Middle moved');
            const sign = Math.sign(to.width - from.width);
            const steps = widths.slice(1).map((width, i) => (width - widths[i]) * sign);
            assert(steps.every(step => step > -0.01), 'Went back ' + widths);
            assert(steps.filter(step => step > 0.01).length >= 5, 'Too few steps ' + widths);
            assert(actor.scale_x === 1 && actor.translation_x === 0, 'Animation left something behind');
        };
        await change('square', 1);
        await change('shaped', 16 / 9);

        // A new shape while the last one is still on its way
        tell('square');
        await delay(120);
        tell('shaped');
        await delay(900);
        checkRatio(player, 16 / 9);
        assert(actor.scale_x === 1, 'Interrupted animation left something behind');

        // Others decide the size of tiled and maximized windows
        for (const mark of ['isTiled', 'assignedTile']) {
            player[mark] = true;
            const tiled = player.get_frame_rect();
            tell('square');
            await delay(600);
            assert(tiled.equal(player.get_frame_rect()), 'Tiled window was resized ' + mark);
            player[mark] = undefined;
            tell('shaped');
            await delay(600);
        }
        player.maximize();
        await delay(500);
        tell('square');
        await delay(500);
        assert(player.maximized_horizontally, 'Maximized window was resized');
        player.unmaximize();
        await delay(1200);
        checkRatio(player, 1);
        tell('shaped');
        await delay(700);
        checkRatio(player, 16 / 9);
        console.log('PiP test passed next shape, interrupted, tiled and maximized');
    }

    async checkBrowserSettings() {
        const s = this._settings;
        const open = async width => {
            const pip = await launch('Picture-in-Picture', 'org.example.PipPlayer');
            await delay(250);
            const frame = pip.get_frame_rect();
            assert(frame.width === width, `Expected browser width ${width}, got ${frame.width}`);
            checkRatio(pip, 16 / 9);
            checkCorner(pip, 'bottom-right');
            return pip;
        };
        const close = async pip => {
            pip.delete(global.get_current_time());
            await until(() => !this._windows.has(pip), 'Browser PiP did not close');
            await delay(250);
        };
        assert(!s.get_boolean('custom-width') && !s.get_boolean('remember-size'), 'Unexpected size defaults');
        s.set_boolean('custom-width', true);
        s.set_boolean('remember-size', true);
        const first = await open(480);
        assert(!s.get_int('last-width'), 'Opening saved a size');
        const shot = new Shell.Screenshot();
        const { x, y } = first.get_frame_rect();
        const pixel = async n => (await shot.pick_color(x + n, y + n))[0].to_string();
        const center = await pixel(80);
        assert(s.get_int('corner-radius') === 12 && await pixel(7) === center, 'Default radius');
        s.set_int('corner-radius', 40);
        await delay(150);
        assert(await pixel(7) !== center, 'Larger radius not painted');
        s.set_boolean('rounded-corners', false);
        s.set_int('corner-radius', 60);
        await delay(150);
        assert(await pixel(0) === center, 'Changing radius enabled rounding');
        s.reset('rounded-corners');
        s.reset('corner-radius');
        await this.resizeDrag(first, 'top-left', -120, -68);
        const width = first.get_frame_rect().width;
        assert(width > 500 && s.get_int('last-width') === width, 'Manual resize not remembered');
        await close(first);
        await close(await open(width));
        s.set_int('default-width', 400);
        assert(!s.get_int('last-width'), 'Edited width did not clear remembered size');
        const custom = await open(400);
        s.set_boolean('remember-size', false);
        await this.resizeDrag(custom, 'top-left', -100, -56);
        await close(custom);
        await close(await open(400));
        s.set_int('default-width', 7680);
        const large = await launch('Picture-in-Picture', 'org.example.PipPlayer');
        await delay(400);
        const area = large.get_work_area_current_monitor();
        const frame = large.get_frame_rect();
        assert(frame.width === area.width && frame.height <= area.height, 'Custom size not bounded');
        checkRatio(large, 16 / 9);
        await close(large);
        s.reset('custom-width');
        s.reset('default-width');
        s.set_boolean('remember-size', true);
        await close(await open(320));
        s.reset('remember-size');
        console.log('PiP test passed browser starting width, remembered resize, bounds and radius');
    }

    async checkDisplays() {
        const workspace = global.workspace_manager.get_active_workspace();
        const area = i => workspace.get_work_area_for_monitor(i);
        const geometry = i => global.display.get_monitor_geometry(i);
        const dock = Main.extensionManager.lookup('dash-to-dock@micxgx.gmail.com').stateObj
            .getSettings('org.gnome.shell.extensions.dash-to-dock');
        this._settings.set_int('offset', 0);
        this._settings.set_string('corner', 'bottom-left');
        this._input.pointer.notify_absolute_motion(this._input.now(), 500, 300);
        await delay(200);
        const one = await launch('Picture-in-Picture', 'org.example.PipPlayer');
        const two = await launch('Bild im Bild', 'org.example.PipGerman');
        assert(geometry(0).width === 3840 && geometry(1).width === 1920, 'Expected 4K and 1920px');
        for (const scale of [1, 1.5, 2, 1.25]) {
            if (scale !== 1) {
                const config = Gio.Subprocess.new(['gdctl', 'set', '-L', '-M', 'Meta-0', '--primary',
                    '--scale', String(scale), '-L', '-M', 'Meta-1', '--scale', '1', '--right-of', 'Meta-0'],
                Gio.SubprocessFlags.NONE);
                await new Promise(resolve => config.wait_async(null, resolve));
                assert(config.get_successful(), 'Could not set scale ' + scale);
            }
            await until(() => geometry(0).width === 3840 / scale && geometry(1).width === 1920 &&
                area(0).x > 0 && area(1).x > geometry(1).x, 'Dock did not reserve space on both displays');
            await delay(750);
            checkCorner(one, 'bottom-left', 0);
            checkCorner(two, 'top-left', 0);
            // The outermost pixel may straddle the window edge at fractional scales.
            await checkCorners(one, true, Number(!Number.isInteger(scale)));
            console.log('PiP test passed 4K at', scale, 'with 100% second display and fixed dock');
        }
        one.move_to_monitor(1);
        await delay(700);
        assert(one.get_monitor() === 1, 'PiP did not move to second monitor');
        this._settings.set_string('corner', 'top-left');
        await delay(600);
        checkCorner(one, 'top-left', 0);
        checkCorner(two, 'top-left', 0);
        one.move_to_monitor(0);
        await delay(700);
        assert(one.get_monitor() === 0, 'PiP did not return to first monitor');
        checkCorner(one, 'top-right', 0);
        checkCorner(two, 'top-left', 0);
        dock.set_string('dock-position', 'RIGHT');
        await until(() => area(0).x + area(0).width < geometry(0).width, 'Right dock not reserved');
        await delay(650);
        checkCorner(one, 'top-right', 0);
        checkCorner(two, 'top-left', 0);
        console.log('PiP test passed separate monitor corners, moving between displays and moving dock');
    }

    async runTests() {
        const modified = GLib.getenv('PIP_TEST_NO_HOOK') === '1';
        const hook = GObject.signal_lookup('pip-before-client-scroll', Clutter.Stage.$gtype);
        assert(modified ? !hook : hook, 'Unexpected hook state');
        await until(() => !Main.layoutManager._startingUp, 'Shell did not start');
        await delay(500);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.modalCount, 'Shell still modal');
        this._input = createInput();
        if (GLib.getenv('PIP_TEST_CHROME') === '1')
            return checkChrome(this);
        const part = GLib.getenv('PIP_TEST_PART');
        if (part === 'browser')
            return this.checkBrowserSettings();
        if (part === 'displays')
            return this.checkDisplays();
        if (part === 'tiling')
            return this.checkTiling();
        if (part === 'player') {
            this._settings.set_boolean('custom-width', true);
            this._settings.set_boolean('remember-size', true);
            await launch('Normal', 'org.example.PipTest');
            this._settings.set_string('corner', 'top-left');
            return this.checkPlayer();
        }
        const other = await launch('Normal', 'org.example.PipTest');
        assert(!this._stopScroll, 'Listening for scrolls without PiP');
        const opening = [];
        const paintId = global.stage.connect('after-paint', () => {
            const actor = global.get_window_actors().find(a =>
                a.get_meta_window().get_title() === 'Picture-in-Picture');
            if (actor?.visible && actor.opacity > 0)
                opening.push([actor.x, actor.y]);
        });
        const pip = await launch('Picture-in-Picture', 'org.example.PipPlayer');
        global.stage.disconnect(paintId);
        const initial = pip.get_frame_rect();
        assert(opening.length && opening.every(([x, y]) => x === initial.x && y === initial.y),
            'Opened outside the corner ' + JSON.stringify(opening));
        checkCorner(pip, 'bottom-right');
        assert(pip.is_above() && pip.is_on_all_workspaces(), 'Missing PiP attributes');
        assert(global.display.focus_window === other, 'Focus was not returned');
        pip.focus(global.get_current_time());
        await new Promise(resolve => GLib.idle_add_once(GLib.PRIORITY_DEFAULT, resolve));
        assert(global.display.focus_window === other, 'PiP could receive a key press');
        console.log('PiP test passed opening, attributes and focus');

        const article = await launch('Picture-in-Picture API - Browser', 'org.example.PipArticle');
        assert(!article.is_above() && !article.is_on_all_workspaces(), 'A page about PiP was treated as PiP');
        // Chrome in Polish
        const translated = await launch('Obraz w\u00a0obrazie', 'org.example.PipPolish');
        assert(translated.is_above(), 'PiP with a translated title was ignored');
        checkCorner(pip, 'bottom-right');
        checkCorner(translated, 'bottom-left');
        const third = await launch('Bild im Bild', 'org.example.PipGerman');
        const fourth = await launch('Imagen en imagen', 'org.example.PipSpanish');
        checkCorner(third, 'top-left');
        checkCorner(fourth, 'top-right');
        const fifth = await launch('Pilt pildis', 'org.example.PipEstonian');
        checkCorner(fifth, 'bottom-right');
        fifth.delete(global.get_current_time());
        await until(() => !this._windows.has(fifth), 'Fifth PiP did not close');
        this._settings.set_string('corner', 'bottom-left');
        await delay(500);
        checkCorner(pip, 'bottom-left');
        checkCorner(translated, 'top-left');
        checkCorner(third, 'top-right');
        checkCorner(fourth, 'bottom-right');
        translated.delete(global.get_current_time());
        await until(() => !this._windows.has(translated), 'Translated PiP did not close');
        const replacement = await launch('Bild-i-bild', 'org.example.PipSwedish');
        checkCorner(replacement, 'top-left');
        checkCorner(third, 'top-right');
        checkCorner(fourth, 'bottom-right');
        for (const window of [third, fourth, replacement])
            window.delete(global.get_current_time());
        await until(() => this._windows.size === 1, 'Extra PiPs did not close');
        this._settings.reset('corner');
        await delay(500);
        console.log('PiP test passed separate corners, live preference and reuse after close');
        article.delete(global.get_current_time());
        await until(() => global.display.focus_window === other, 'Focus did not return from the page');
        console.log('PiP test passed page about picture-in-picture');

        await checkCorners(pip, true);
        this._settings.set_boolean('rounded-corners', false);
        await delay(100);
        await checkCorners(pip, false);
        this._settings.set_boolean('rounded-corners', true);
        await delay(100);
        await checkCorners(pip, true);
        console.log('PiP test passed painted corners and live toggle');

        const { pointer, keyboard, now } = this._input;
        pointer.notify_absolute_motion(now(), 640, 400);
        await delay(250);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.modalCount, 'Pointer activated Overview');
        const hover = async (window = pip) => {
            const frame = window.get_frame_rect();
            pointer.notify_absolute_motion(now(), frame.x + 120, frame.y + 80);
            await delay(80);
            assert(window.has_pointer(), 'Pointer missed PiP');
        };
        // A regular press has no grab-op-end to trigger focus restoration.
        await hover();
        pointer.notify_button(now(), 1, Clutter.ButtonState.PRESSED);
        await delay(150);
        assert(global.display.focus_window === pip && !this._grabbedWindow,
            'Focus returned before the client could request a resize');
        pointer.notify_button(now(), 1, Clutter.ButtonState.RELEASED);
        await until(() => global.display.focus_window === other, 'Focus stuck after plain click');
        console.log('PiP test passed held press and focus return without a grab');

        if (modified) {
            keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
            await delay(80);
        }
        const wheel = direction => pointer.notify_discrete_scroll(now(), direction, Clutter.ScrollSource.WHEEL);
        const { DOWN, UP, RIGHT } = Clutter.ScrollDirection;
        await hover();
        wheel(RIGHT);
        await delay(100);
        await until(() => !Main.modalCount, 'Horizontal gesture still active');
        // Super+horizontal scroll is a Shell workspace shortcut.
        if (other.get_workspace() !== global.workspace_manager.get_active_workspace()) {
            other.get_workspace().activate(global.get_current_time());
            await delay(500);
        }
        checkCorner(pip, 'bottom-right');

        for (const [direction, corner] of [
            [DOWN, 'bottom-left'], [DOWN, 'top-left'], [DOWN, 'top-right'], [DOWN, 'bottom-right'],
            [UP, 'top-right'], [UP, 'top-left'], [UP, 'bottom-left'], [UP, 'bottom-right'],
        ]) {
            await hover();
            await checkSlide(pip, () => wheel(direction), corner);
        }
        assert(this._settings.get_string('corner') === 'bottom-right', 'Scroll changed default');

        const second = await launch('Kuva kuvassa', 'org.example.PipFinnish');
        await hover();
        await checkSlide(pip, () => wheel(DOWN), 'top-left');
        await hover();
        await checkSlide(pip, () => wheel(UP), 'bottom-right');
        checkCorner(second, 'bottom-left');
        second.delete(global.get_current_time());
        await until(() => !this._windows.has(second), 'Second PiP did not close');
        console.log('PiP test passed skipping occupied corners in both directions');

        const swipe = dy => pointer.notify_scroll_continuous(now(), 0, dy,
            Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.NONE);
        await hover();
        swipe(3);
        swipe(3);
        swipe(4);
        await delay(500);
        checkCorner(pip, 'bottom-left');
        await hover();
        swipe(-3);
        await delay(500);
        checkCorner(pip, 'bottom-right');
        console.log('PiP test passed touchpad swipes');

        await hover();
        wheel(DOWN);
        await delay(60);
        wheel(UP);
        await delay(450);
        checkCorner(pip, 'bottom-right');
        console.log('PiP test passed mid-slide reversal');

        St.Settings.get().inhibit_animations();
        await hover();
        wheel(UP);
        await delay(80);
        checkCorner(pip, 'top-right');
        await hover();
        wheel(DOWN);
        await delay(80);
        checkCorner(pip, 'bottom-right');
        St.Settings.get().uninhibit_animations();
        assert(other.get_workspace() === global.workspace_manager.get_active_workspace(),
            'Wheel event leaked to workspace switching');
        console.log('PiP test passed disabled animations');

        await hover();
        if (!modified)
            keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
        await delay(60);
        pointer.notify_button(now(), 1, Clutter.ButtonState.PRESSED);
        await delay(100);
        pointer.notify_absolute_motion(now(), 1030, 660);
        await delay(80);
        pointer.notify_absolute_motion(now(), 750, 450);
        await delay(80);
        pointer.notify_absolute_motion(now(), 350, 240);
        await delay(120);
        assert(this._grabbedWindow === pip, 'Drag not started');
        pointer.notify_button(now(), 1, Clutter.ButtonState.RELEASED);
        keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
        await delay(500);
        checkCorner(pip, 'top-left');
        assert(this._settings.get_string('corner') === 'top-left', 'Drag did not save corner');
        assert(global.display.focus_window === other, 'Focus was not returned after drag');
        console.log('PiP test passed drag snap and focus');

        for (const edge of ['right', 'bottom', 'corner', 'top-left']) {
            const sizes = await this.resizeDrag(pip, edge, 96, 24);
            console.log('PiP test resize', edge, JSON.stringify(sizes));
            if (Meta.ExternalConstraintInfo?.prototype.set_rect) {
                assert(sizes.every(([w, h], i) => Math.abs(h - w * 9 / 16) <= 0.6 &&
                    (i === 0 || (w - sizes[i - 1][0]) * (edge === 'top-left' ? -1 : 1) >= 0)),
                'Ratio drift or reversal during drag');
            }
            checkRatio(pip, 16 / 9);
            checkCorner(pip, 'top-left');
            await checkCorners(pip, true);
        }
        if (part !== 'pip')
            await this.checkPlayer();
        this._settings.set_boolean('lock-aspect-ratio', false);
        pip.move_resize_frame(true, 20, 52, 330, 250);
        await delay(350);
        checkRatio(pip, 330 / 250);
        pip.move_resize_frame(true, 20, 52, 320, 180);
        await delay(350);
        this._settings.set_boolean('lock-aspect-ratio', true);
        pip.move_resize_frame(true, 20, 52, 400, 180);
        await delay(350);
        checkRatio(pip, 16 / 9);
        assert(pip.get_frame_rect().width === 400, 'Width-only resize ignored');
        pip.make_fullscreen();
        await delay(550);
        assert(pip.is_fullscreen() && !pip.get_compositor_private().get_effect('pip-corner-rounded'),
            'Browser mask still applied in fullscreen');
        pip.unmake_fullscreen();
        await delay(700);
        checkRatio(pip, 16 / 9);
        await checkCorners(pip, true);
        checkCorner(pip, 'top-left');
        console.log('PiP test passed aspect lock, resize gestures, fullscreen and live toggle');

        this._settings.set_int('offset', 45);
        this._settings.set_string('corner', 'top-right');
        this._settings.set_boolean('always-on-top', false);
        this._settings.set_boolean('always-on-all-workspaces', false);
        await delay(500);
        checkCorner(pip, 'top-right', 45);
        assert(!pip.is_above() && !pip.is_on_all_workspaces(), 'Attributes still set');
        this._settings.set_boolean('always-on-top', true);
        this._settings.set_boolean('always-on-all-workspaces', true);
        console.log('PiP test passed live settings');

        Main.overview.show();
        await delay(600);
        const hasPreview = actor => actor instanceof Workspace
            ? actor.containsMetaWindow(pip) : actor.get_children().some(hasPreview);
        assert(hasPreview(Main.layoutManager.overviewGroup), 'Missing initial preview');
        this._settings.set_boolean('do-not-show-on-overview', true);
        assert(!hasPreview(Main.layoutManager.overviewGroup), 'Preview still shown');
        this._settings.set_boolean('do-not-show-on-overview', false);
        assert(hasPreview(Main.layoutManager.overviewGroup), 'Preview not restored');
        await delay(350);
        Main.overview.hide();
        await until(() => !Main.overview.visible, 'Overview remained open');
        console.log('PiP test passed Overview updates');

        this._settings.set_boolean('do-not-show-on-overview', true);
        const actor = pip.get_compositor_private();
        const group = Main.layoutManager.overviewGroup;
        const hasThumbnail = node => node instanceof WorkspaceThumbnail
            ? node._lookupIndex(pip) !== -1 : node.get_children().some(hasThumbnail);
        const copies = () => group.get_children().filter(child =>
            child instanceof Clutter.Clone && child.source === actor);
        const sampleOverview = async show => {
            const values = [];
            const id = global.stage.connect('after-paint', () => {
                const layers = [actor, ...copies()].filter(layer => layer.mapped);
                values.push(layers.reduce((sum, layer) => sum + layer.get_paint_opacity(), 0));
            });
            if (show)
                Main.overview.show();
            else
                Main.overview.hide();
            await delay(500);
            global.stage.disconnect(id);
            assert(copies().length === 0, 'Temporary PiP actor survived the transition');
            return values;
        };
        this._settings.set_int('offset', 0);
        await delay(350);
        for (const sticky of [true, false]) {
            this._settings.set_boolean('always-on-all-workspaces', sticky);
            const entering = await sampleOverview(true);
            assert(!hasPreview(group) && !hasThumbnail(group), 'PiP leaked into Overview');
            const leaving = await sampleOverview(false);
            for (const fade of [entering, leaving.reverse()]) {
                assert(new Set(fade.filter(v => v > 0 && v < 255)).size >= 4, 'Missing PiP fade');
                assert(fade.every((v, i) => v <= (fade[i - 1] ?? 255)), 'PiP flashed during Overview');
            }
            assert(actor.mapped && actor.opacity === 255, 'PiP not restored on desktop');
            checkCorner(pip, 'top-right', 0);
            console.log('PiP test passed Overview fade, sticky', sticky, entering.join(','), leaving.join(','));
        }
        this._settings.set_boolean('always-on-all-workspaces', true);
        Main.overview.show();
        await delay(80);
        Main.overview.hide();
        await until(() => !Main.overview.visible, 'Overview remained open');
        assert(actor.mapped && !copies().length, 'PiP leaked after quick Overview toggle');
        this._settings.set_boolean('do-not-show-on-overview', false);
        this._settings.set_int('offset', 45);

        const selectedApp = 'org.example.PipTest.desktop';
        const showtimeApp = 'org.gnome.Showtime.desktop';
        const appsKey = 'auto-pip-apps';
        assert(!other.is_above() && !other.is_on_all_workspaces(), 'Unselected app pinned');
        this._settings.set_boolean('custom-width', true);
        const originalWidth = other.get_frame_rect().width;
        this._settings.set_strv(appsKey, [showtimeApp, selectedApp]);
        await delay(500);
        checkCorner(other, 'bottom-right', 45);
        assert(other.is_above() && other.is_on_all_workspaces(), 'Selected app not pinned');
        assert(other.get_frame_rect().width === originalWidth, 'Browser width changed an automatic PiP');
        this._settings.reset('custom-width');
        other.move_resize_frame(true, 100, 100, 480, 290);
        await delay(500);
        assert(other.is_above(), 'Hysteresis failed');
        checkRatio(other, 16 / 9);
        assert(!other.get_compositor_private().get_effect('pip-corner-rounded'),
            'Selected application received browser corner mask');
        other.move_resize_frame(true, 100, 100, 640, 450);
        await delay(500);
        assert(!other.is_above() && !other.is_on_all_workspaces(), 'Large window still pinned');
        this._settings.set_int('auto-pip-size', 60);
        await delay(500);
        checkCorner(other, 'bottom-right', 45);
        assert(other.is_above(), 'Size preference did not apply');
        this._settings.set_strv(appsKey, []);
        assert(!other.is_above() && !other.is_on_all_workspaces(), 'Removed app still pinned');
        assert(pip.is_above(), 'Browser PiP lost when app list cleared');
        other.move_resize_frame(true, 100, 100, 400, 250);
        await delay(250);
        checkRatio(other, 400 / 250);
        this._settings.reset('auto-pip-size');
        this._settings.reset(appsKey);
        console.log('PiP test passed live app selection, custom size and removal');

        const video = GLib.getenv('PIP_TEST_VIDEO') ??
            '/usr/share/help/C/gnome-help/figures/display-dual-monitors.webm';
        if (GLib.find_program_in_path('showtime') && GLib.file_test(video, GLib.FileTest.IS_REGULAR)) {
            this._settings.set_strv(appsKey, [showtimeApp]);
            // Let Showtime register its media controls before GStreamer starts
            // decoding. Opening a clip during registration can deadlock the player.
            this._showtime = Gio.Subprocess.new(['showtime'], Gio.SubprocessFlags.NONE);
            const playerPid = Number(this._showtime.get_identifier());
            const findPlayer = except => global.get_window_actors().map(a => a.get_meta_window())
                .find(w => w !== except && w.get_pid() === playerPid &&
                    (w.get_wm_class() === 'org.gnome.Showtime' ||
                        w.get_gtk_application_id() === 'org.gnome.Showtime'));
            await until(() => findPlayer(), 'Showtime did not open');
            const welcome = findPlayer();
            await delay(600);
            Gio.Subprocess.new(['showtime', '--new-window', video], Gio.SubprocessFlags.NONE);
            await until(() => findPlayer(welcome), 'Showtime did not open the video');
            const player = findPlayer(welcome);
            welcome.delete(Math.floor(now() / 1000) >>> 0);
            await delay(1300);
            const natural = player.get_frame_rect();
            const ratio = natural.width / natural.height;
            const before = await playbackPosition();
            // Resize in place. A separate move before the Wayland buffer arrives
            // would add an unrelated backwards step to the sampled slide.
            await checkSlide(player, () => player.move_resize_frame(true,
                natural.x, natural.y, 380, 220), 'bottom-right', 45);
            assert(player.is_above() && player.is_on_all_workspaces(), 'Video did not enter PiP');
            checkRatio(player, ratio);
            assert(!player.get_compositor_private().get_effect('pip-corner-rounded'),
                'Showtime received a second corner mask');
            this._settings.set_boolean('do-not-show-on-overview', true);
            if (modified)
                keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
            await hover(player);
            await checkSlide(player, () => wheel(DOWN), 'bottom-left', 45);
            await hover(player);
            await checkSlide(player, () => wheel(UP), 'bottom-right', 45);
            if (modified)
                keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
            await delay(150);
            Main.overview.show();
            await delay(450);
            Main.overview.hide();
            await delay(450);
            checkCorner(player, 'bottom-right', 45);
            const after = await playbackPosition();
            assert(after > before, 'Video playback stalled');
            console.log('PiP test playback advanced', before, after);
            this._settings.set_boolean('do-not-show-on-overview', false);
            player.move_resize_frame(true, 100, 100, 700, 500);
            await delay(500);
            assert(!player.is_above() && !player.is_on_all_workspaces(), 'Large video still pinned');
            player.move_resize_frame(true, 100, 100, 380, 220);
            await delay(550);
            player.make_fullscreen();
            await delay(550);
            assert(player.is_fullscreen() && !player.is_above() && !player.is_on_all_workspaces(),
                'Fullscreen video still pinned');
            player.unmake_fullscreen();
            await delay(700);
            checkCorner(player, 'bottom-right', 45);
            checkRatio(player, ratio);
            assert(player.is_above(), 'Video did not return to PiP from fullscreen');
            player.delete(Math.floor(now() / 1000) >>> 0);
            await until(() => !findPlayer(), 'Video player did not close');
            await new Promise(resolve => this._showtime.wait_async(null, resolve));
            this._showtime = null;
            this._settings.reset(appsKey);
            console.log('PiP test passed real Showtime, playback, resizing and fullscreen');
        } else {
            console.log('PiP test skipped real Showtime (need showtime and PIP_TEST_VIDEO)');
        }

        this._settings.set_string('corner', 'bottom-left');
        await delay(90);
        super.disable();
        assert(!actor.get_effect('pip-corner-rounded'), 'Corner mask leaked on disable');
        const stopped = pip.get_frame_rect();
        await delay(450);
        assert(pip.get_frame_rect().x === stopped.x && pip.get_frame_rect().y === stopped.y,
            'Motion continued after disable');
        assert(!pip.is_above() && !pip.is_on_all_workspaces(), 'Attributes leaked on disable');
        super.enable();
        await delay(500);
        checkCorner(pip, 'bottom-left', 45);
        this._settings.set_string('corner', 'bottom-right');
        await delay(80);
        pip.delete(Math.floor(now() / 1000) >>> 0);
        await until(() => !this._windows.has(pip), 'Closed PiP still tracked');
        assert(!this._stopScroll, 'Scroll handler survived the last PiP');
        await delay(450);
        console.log('PiP test passed disable, re-enable and close mid-slide');

        this.openPreferences();
        await until(() => global.get_window_actors().some(actor =>
            actor.get_meta_window().get_title() === this.metadata.name), 'Preferences did not open');
        await delay(500);
        await until(() => GLib.file_test(GLib.get_home_dir() + '/prefs-ok', GLib.FileTest.EXISTS),
            'Preferences picker test failed');
        console.log('PiP test passed preferences, app picker, size control and removal');
    }
}
