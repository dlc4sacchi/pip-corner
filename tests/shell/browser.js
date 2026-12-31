import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import { assert, delay, until, launch, checkCorner, checkRatio } from './helpers.js';

// Exercise the real Wayland client-side edge handles in a disposable profile.
export async function checkChrome(manager) {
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
        assert(!manager._pip(browser), 'Main browser tracked as PiP');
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
        await until(() => [...manager._pipWindows()].length === 1, 'No Chrome PiP');
        const [[pip]] = manager._pipWindows();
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
        await until(() => ![...manager._pipWindows()].length, 'Chrome PiP did not close');
        await delay(400);
        await toggle();
        await until(() => [...manager._pipWindows()].length === 1, 'Chrome PiP did not reopen');
        await delay(650);
        const [[reopened]] = manager._pipWindows();
        assert(reopened.get_frame_rect().width === saved, 'Chrome did not reopen at the saved width');
        console.log('PiP test passed Chrome starting and remembered widths', opened.width, saved);
    } finally {
        chrome.send_signal(15);
        await new Promise(resolve => chrome.wait_async(null, resolve));
    }
}

export async function checkBrowserSettings(manager) {
    const s = manager._settings;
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
        await until(() => !manager._pip(pip), 'Browser PiP did not close');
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
    await manager.resizeDrag(first, 'top-left', -120, -68);
    const width = first.get_frame_rect().width;
    assert(width > 500 && s.get_int('last-width') === width, 'Manual resize not remembered');
    await close(first);
    await close(await open(width));
    s.set_int('default-width', 400);
    assert(!s.get_int('last-width'), 'Edited width did not clear remembered size');
    const custom = await open(400);
    s.set_boolean('remember-size', false);
    await manager.resizeDrag(custom, 'top-left', -100, -56);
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
