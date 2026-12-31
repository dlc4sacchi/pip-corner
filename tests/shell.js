import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Manager from './manager.js';
import {
    assert, delay, until, launch, checkCorner, checkSlide, checkRatio, checkCorners, createInput,
} from './shell/helpers.js';
import { checkBrowserSettings, checkChrome } from './shell/browser.js';
import { checkPlayer } from './shell/player.js';
import { checkTiling } from './shell/tiling.js';
import { checkDisplays } from './shell/displays.js';
import { checkOverview } from './shell/overview.js';

async function playbackPosition() {
    const result = await Gio.DBus.session.call('org.mpris.MediaPlayer2.org.gnome.Showtime',
        '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
        null, Gio.DBusCallFlags.NONE, 1500, null);
    return result.deepUnpack()[0].deepUnpack();
}

export default class TestManager extends Manager {
    enable() {
        this.enableWithoutTests();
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

    enableWithoutTests() {
        super.enable();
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
            return checkBrowserSettings(this);
        if (part === 'displays')
            return checkDisplays(this);
        if (part === 'tiling')
            return checkTiling(this);
        if (part === 'player') {
            this._settings.set_boolean('custom-width', true);
            this._settings.set_boolean('remember-size', true);
            await launch('Normal', 'org.example.PipTest');
            this._settings.set_string('corner', 'top-left');
            return checkPlayer(this);
        }
        const other = await launch('Normal', 'org.example.PipTest');
        const pip = await this.checkOpening(other);
        await this.checkOtherWindows(pip, other);
        await this.checkGestures(pip, other, modified);
        await this.checkResize(pip, part);
        await checkOverview(pip, this._settings);
        await this.checkAutomaticPiP(pip, other);
        await this.checkShowtime(modified);
        await this.checkShutdown(pip);
        await this.checkPreferences();
    }

    async checkOpening(other) {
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
        return pip;
    }

    async checkOtherWindows(pip, other) {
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
        await until(() => !this._pip(fifth), 'Fifth PiP did not close');
        this._settings.set_string('corner', 'bottom-left');
        await delay(500);
        checkCorner(pip, 'bottom-left');
        checkCorner(translated, 'top-left');
        checkCorner(third, 'top-right');
        checkCorner(fourth, 'bottom-right');
        translated.delete(global.get_current_time());
        await until(() => !this._pip(translated), 'Translated PiP did not close');
        const replacement = await launch('Bild-i-bild', 'org.example.PipSwedish');
        checkCorner(replacement, 'top-left');
        checkCorner(third, 'top-right');
        checkCorner(fourth, 'bottom-right');
        for (const window of [third, fourth, replacement])
            window.delete(global.get_current_time());
        await until(() => [...this._pipWindows()].length === 1, 'Extra PiPs did not close');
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
    }

    async checkGestures(pip, other, modified) {
        const { pointer, keyboard, now, hover, wheel } = this._input;
        pointer.notify_absolute_motion(now(), 640, 400);
        await delay(250);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.modalCount, 'Pointer activated Overview');
        // A regular press has no grab-op-end to trigger focus restoration.
        await hover(pip);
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
        const { DOWN, UP, RIGHT } = Clutter.ScrollDirection;
        await hover(pip);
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
            await hover(pip);
            await checkSlide(pip, () => wheel(direction), corner);
        }
        assert(this._settings.get_string('corner') === 'bottom-right', 'Scroll changed default');

        const second = await launch('Kuva kuvassa', 'org.example.PipFinnish');
        await hover(pip);
        await checkSlide(pip, () => wheel(DOWN), 'top-left');
        await hover(pip);
        await checkSlide(pip, () => wheel(UP), 'bottom-right');
        checkCorner(second, 'bottom-left');
        second.delete(global.get_current_time());
        await until(() => !this._pip(second), 'Second PiP did not close');
        console.log('PiP test passed skipping occupied corners in both directions');

        const swipe = dy => pointer.notify_scroll_continuous(now(), 0, dy,
            Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.NONE);
        await hover(pip);
        swipe(3);
        swipe(3);
        swipe(4);
        await delay(500);
        checkCorner(pip, 'bottom-left');
        await hover(pip);
        swipe(-3);
        await delay(500);
        checkCorner(pip, 'bottom-right');
        console.log('PiP test passed touchpad swipes');

        await hover(pip);
        wheel(DOWN);
        await delay(60);
        wheel(UP);
        await delay(450);
        checkCorner(pip, 'bottom-right');
        console.log('PiP test passed mid-slide reversal');

        St.Settings.get().inhibit_animations();
        await hover(pip);
        wheel(UP);
        await delay(80);
        checkCorner(pip, 'top-right');
        await hover(pip);
        wheel(DOWN);
        await delay(80);
        checkCorner(pip, 'bottom-right');
        St.Settings.get().uninhibit_animations();
        assert(other.get_workspace() === global.workspace_manager.get_active_workspace(),
            'Wheel event leaked to workspace switching');
        console.log('PiP test passed disabled animations');

        await hover(pip);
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
    }

    async checkResize(pip, part) {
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
            await checkPlayer(this);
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
    }

    async checkAutomaticPiP(pip, other) {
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
    }

    async checkShowtime(modified) {
        const appsKey = 'auto-pip-apps';
        const showtimeApp = 'org.gnome.Showtime.desktop';
        const { keyboard, now, hover, wheel } = this._input;
        const { DOWN, UP } = Clutter.ScrollDirection;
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
    }

    async checkShutdown(pip) {
        const actor = pip.get_compositor_private();
        this._settings.set_string('corner', 'bottom-left');
        await delay(90);
        super.disable();
        assert(!actor.get_effect('pip-corner-rounded'), 'Corner mask leaked on disable');
        const stopped = pip.get_frame_rect();
        await delay(450);
        assert(pip.get_frame_rect().x === stopped.x && pip.get_frame_rect().y === stopped.y,
            'Motion continued after disable');
        assert(!pip.is_above() && !pip.is_on_all_workspaces(), 'Attributes leaked on disable');
        this.enableWithoutTests();
        await delay(500);
        checkCorner(pip, 'bottom-left', 45);
        this._settings.set_string('corner', 'bottom-right');
        await delay(80);
        pip.delete(global.get_current_time());
        await until(() => !this._pip(pip), 'Closed PiP still tracked');
        assert(!this._stopScroll, 'Scroll handler survived the last PiP');
        await delay(450);
        console.log('PiP test passed disable, re-enable and close mid-slide');
    }

    async checkPreferences() {
        this.openPreferences();
        await until(() => global.get_window_actors().some(actor =>
            actor.get_meta_window().get_title() === this.metadata.name), 'Preferences did not open');
        await delay(500);
        await until(() => GLib.file_test(GLib.get_home_dir() + '/prefs-ok', GLib.FileTest.EXISTS),
            'Preferences picker test failed');
        console.log('PiP test passed preferences, app picker, size control and removal');
    }
}
