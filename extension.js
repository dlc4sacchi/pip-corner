import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { TransientSignalHolder } from 'resource:///org/gnome/shell/misc/signalTracker.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    correctAspect, fitWindow, followApp, isTiled, normalSize, setAspectLock, shapedFrame, unfollowApp,
} from './aspect.js';
import { moveToCorner, resizeWindow, stopMotion } from './motion.js';
import { Overview } from './overview.js';
import { syncCorners } from './corners.js';
import { CORNERS, cornerPosition, fitsAutoPiP, nearestCorner, rotateCorner } from './placement.js';
import { isPiPTitle } from './titles.js';

// Let a player commit its own size first when it opens or leaves fullscreen.
const PLAYER_SETTLE_MS = 300;
// Some players change their title without ever sending a new frame size.
const TITLE_RESIZE_TIMEOUT_MS = 200;

const POINTER_BUTTONS = Clutter.ModifierType.BUTTON1_MASK |
    Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK |
    Clutter.ModifierType.BUTTON4_MASK | Clutter.ModifierType.BUTTON5_MASK;

function hasPiPClass(window) {
    return [window.get_wm_class(), window.get_wm_class_instance()]
        .some(value => /picture.?in.?picture/i.test(value ?? ''));
}

function isMove(op) {
    return op === Meta.GrabOp.MOVING || op === Meta.GrabOp.MOVING_UNCONSTRAINED ||
        op === Meta.GrabOp.KEYBOARD_MOVING;
}

function containsPoint(rect, x, y) {
    return x >= rect.x && x < rect.x + rect.width &&
        y >= rect.y && y < rect.y + rect.height;
}

export default class PipCorner extends Extension {
    enable() {
        this._settings = this.getSettings();
        // A window lives here from map to unmanage. Its optional pip state lasts
        // only while the title, class or Automatic PiP list makes it eligible.
        this._tracked = new Map();
        this._autoApps = new Set(this._settings.get_strv('auto-pip-apps'));
        this._focusRestoreId = 0;
        this._grabbedWindow = null;
        this._savingCorner = false;
        this._wheelTime = null;
        this._signals = new TransientSignalHolder();
        this._overview = new Overview(this._signals);

        this._settings.connectObject('changed', (_settings, key) => this._settingChanged(key),
            this._signals);
        global.display.connectObject(
            'notify::focus-window', () => this._queueFocusRestore(),
            'grab-op-begin', (_display, window, op) => {
                this._grabbedWindow = window;
                const tracked = this._tracked.get(window);
                if (!tracked)
                    return;
                tracked.resizing = !isMove(op);
                tracked.stopResize?.();
                if (tracked.pip)
                    stopMotion(tracked.pip);
            },
            // After a tiling extension has placed the dragged window
            'grab-op-end', (_display, window, op) => this._endGrab(window, op),
            GObject.ConnectFlags.AFTER,
            'window-entered-monitor', (_display, _monitor, window) => {
                const state = this._pip(window);
                if (state?.active && this._grabbedWindow !== window)
                    state.corner = this._freeCorner(window, state.corner);
                this._updateWindow(window);
            },
            'workareas-changed', () => {
                for (const [window] of this._pipWindows())
                    this._updateWindow(window);
            }, this._signals);
        global.workspace_manager.connectObject('workspace-switched',
            () => this._queueFocusRestore(), this._signals);
        // Place before the first paint so Shell's own opening animation starts in the corner.
        global.window_manager.connectObject('map', (_wm, actor) =>
            this._addWindow(actor.get_meta_window(), true), this._signals);

        // Shell can shut down without disabling extensions first.
        global.connectObject('shutdown', () => this._disconnectScroll(), this._signals);
        for (const actor of global.get_window_actors())
            this._addWindow(actor.get_meta_window(), false);
        this._queueFocusRestore();
    }

    _pip(window) {
        return this._tracked.get(window)?.pip;
    }

    *_pipWindows() {
        for (const [window, tracked] of this._tracked) {
            if (tracked.pip)
                yield [window, tracked.pip];
        }
    }

    _addWindow(window, opening) {
        if (!window || window.get_window_type() !== Meta.WindowType.NORMAL || this._tracked.has(window))
            return;

        // A window can already be small when the screen is unlocked.
        const tracked = {
            owner: new GObject.Object(),
            titleIsPiP: isPiPTitle(window.get_title()),
            home: null,
            pip: null,
        };
        this._tracked.set(window, tracked);
        followApp(window, tracked, previous => {
            const state = tracked.pip;
            if (state && state.managed !== tracked.managed) {
                setAspectLock(window, state, false);
                this._syncAspectLock(window, state);
                this._syncCorners(window, state, state.active);
            }
            // An app that just started asking may still be busy with its own size.
            if (tracked.ratio !== previous)
                this._queueShape(window, tracked, previous ? 0 : PLAYER_SETTLE_MS);
        });
        const restored = () => {
            tracked.stopResize?.();
            this._queueShape(window, tracked);
            this._updateWindow(window);
        };
        window.connectObject(
            'notify::title', () => this._titleChanged(window, tracked),
            // Tiling extensions don't announce that they let go of a window.
            'size-changed', () => {
                if (tracked.shapeLater && normalSize(window) && this._grabbedWindow !== window)
                    return restored();
                const state = tracked.pip;
                if (state?.effect && this._grabbedWindow === window)
                    this._syncCorners(window, state, normalSize(window));
                if (state)
                    this._updateWindow(window);
            },
            'notify::fullscreen', restored,
            'notify::maximized-horizontally', restored,
            'notify::maximized-vertically', restored,
            'unmanaged', () => this._forgetWindow(window), tracked.owner);
        this._watchWindow(window, opening);
    }

    _forgetWindow(window, restore = false) {
        const tracked = this._tracked.get(window);
        if (tracked.pip)
            this._unwatchWindow(window, restore);
        this._tracked.delete(window);
        this._stopWaiting(window, tracked);
        if (tracked.shapeId)
            GLib.Source.remove(tracked.shapeId);
        tracked.stopResize?.();
        window.disconnectObject(tracked.owner);
        unfollowApp(window, tracked);
    }

    // Give a window the shape its app asks for, unless something else decides its size.
    _queueShape(window, tracked, delay = PLAYER_SETTLE_MS) {
        if (tracked.shapeId) {
            GLib.Source.remove(tracked.shapeId);
            tracked.shapeId = 0;
        }
        tracked.shapeLater = false;
        if (!tracked.ratio)
            return;
        tracked.shapeId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, delay, () => {
            tracked.shapeId = 0;
            tracked.shapeLater = this._grabbedWindow === window || !normalSize(window);
            if (!tracked.ratio || tracked.titleIsPiP || tracked.waitId || tracked.shapeLater ||
                tracked.pip?.active || !window.allows_resize())
                return;
            const target = shapedFrame(window, tracked.ratio);
            if (target)
                resizeWindow(window, tracked, target);
        });
    }

    _titleChanged(window, tracked) {
        const enteringPiP = isPiPTitle(window.get_title());
        if (enteringPiP === tracked.titleIsPiP)
            return;

        tracked.titleIsPiP = enteringPiP;
        tracked.inPlace = enteringPiP;
        tracked.stopResize?.();
        if (enteringPiP)
            tracked.home = normalSize(window) ? window.get_frame_rect() : null;
        if (tracked.pip)
            this._unwatchWindow(window, true);

        // Moving a window while its app changes the size can bring the old size back.
        this._stopWaiting(window, tracked);
        const resized = () => {
            const { home } = tracked;
            this._stopWaiting(window, tracked);
            // Also give back the size. Growing apps can pass through a smaller one first.
            if (!enteringPiP && home && normalSize(window))
                window.move_resize_frame(true, home.x, home.y, home.width, home.height);
            this._watchWindow(window, false);
            // The app may have changed its shape in the meantime.
            this._queueShape(window, tracked);
        };
        tracked.resizedId = window.connect('size-changed', resized);
        tracked.waitId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, TITLE_RESIZE_TIMEOUT_MS, () => {
            tracked.waitId = 0;
            resized();
        });
    }

    _stopWaiting(window, tracked) {
        if (tracked.waitId)
            GLib.Source.remove(tracked.waitId);
        tracked.waitId = 0;
        if (tracked.resizedId)
            window.disconnect(tracked.resizedId);
        tracked.resizedId = 0;
    }

    _matchesAutoApp(window) {
        if (!this._autoApps.size || window.get_transient_for())
            return false;

        // Shell resolves desktop files for native, Flatpak and XWayland clients.
        // On first map the tracker may not yet have associated the window.
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        return this._autoApps.has(app?.get_id()) ||
            [window.get_gtk_application_id(), window.get_wm_class(), window.get_wm_class_instance()]
                .some(id => id && this._autoApps.has(`${id}.desktop`));
    }

    _watchWindow(window, opening) {
        const tracked = this._tracked.get(window);
        if (tracked.pip || tracked.waitId)
            return;

        const auto = !tracked.titleIsPiP && !hasPiPClass(window);
        if (auto && !this._matchesAutoApp(window))
            return;

        const state = {
            auto,
            active: false,
            madeAbove: false,
            madeSticky: false,
            limit: this._settings.get_int('auto-pip-size'),
            get resizing() {
                return tracked.resizing;
            },
        };
        tracked.pip = state;
        this._syncAspectLock(window, state);
        // Client-side decorations can shift the frame as Shell finishes
        // restoring a fullscreen window, without another size change.
        window.get_compositor_private()?.connectObject('effects-completed', () => {
            // With animations off, a monitor move can finish its effect before
            // Mutter has switched monitors. Let window-entered-monitor place it.
            if (state.active && !state.timeline && !window.minimized && this._grabbedWindow !== window &&
                global.display.get_monitor_index_for_rect(window.get_frame_rect()) === window.get_monitor())
                this._updateWindow(window);
        }, this._signals);
        this._updateWindow(window, opening);
        if (opening && state.active && state.browser)
            this._sizeBrowser(window, state.corner);
    }

    _sizeBrowser(window, corner) {
        const saved = this._settings.get_boolean('remember-size') && this._settings.get_int('last-width');
        const custom = this._settings.get_boolean('custom-width') && this._settings.get_int('default-width');
        const width = saved || custom;
        if (!width || !window.allows_resize())
            return;

        const frame = window.get_frame_rect();
        const area = window.get_work_area_current_monitor();
        const size = fitWindow(window, area, width, frame.width / frame.height);
        if (!size || (size.width === frame.width && size.height === frame.height))
            return;
        const { x, y } = cornerPosition(corner, this._settings.get_int('offset'), area, size);
        window.move_resize_frame(true, x, y, size.width, size.height);
    }

    _syncCorners(window, state, active) {
        const rounded = active && state.browser && this._settings.get_boolean('rounded-corners');
        syncCorners(window, state, rounded ? this._settings.get_int('corner-radius') : 0);
    }

    _syncAspectLock(window, state) {
        // An app that can ask for a shape is responsible for it, also while it doesn't.
        const tracked = this._tracked.get(window);
        state.managed = Boolean(tracked.managed);
        // Players that switch in place or request a shape choose their own PiP size.
        state.browser = !state.auto && !tracked.inPlace && !state.managed;
        setAspectLock(window, state,
            !state.managed && this._settings.get_boolean('lock-aspect-ratio'));
    }

    // Reserve destinations even while windows are still sliding. When changing
    // the preference, assign corners in order, ignoring the old destinations.
    _freeCorner(window, preferred, step = 1, reassign = false) {
        const occupied = new Set();
        const sticky = window.is_on_all_workspaces() || this._settings.get_boolean('always-on-all-workspaces');
        for (const [other, state] of this._pipWindows()) {
            if (other === window && reassign)
                break;
            if (other !== window && state.active && other.get_monitor() === window.get_monitor() &&
                (sticky || other.located_on_workspace(window.get_workspace())))
                occupied.add(state.corner);
        }
        let corner = preferred;
        for (let i = 0; i < CORNERS.length; i++) {
            if (!occupied.has(corner))
                return corner;
            corner = rotateCorner(corner, step);
        }
        return preferred;
    }

    _updateWindow(window, opening = false) {
        const state = this._pip(window);
        if (!state || this._grabbedWindow === window)
            return;

        const frame = window.get_frame_rect();
        const valid = normalSize(window) && frame.width > 0 && frame.height > 0;
        if (!valid && state.active)
            state.entrySize = frame;
        // Fitting the ratio at a player's minimum size can take a qualifying
        // resize just past the entry threshold. Use the usual exit tolerance.
        const entering = state.entrySize?.width === frame.width && state.entrySize.height === frame.height;
        const active = valid && (!state.auto ||
            fitsAutoPiP(window.get_work_area_current_monitor(), frame, state.active || entering, state.limit));
        // On unfullscreen, notify::fullscreen precedes the restored Wayland buffer.
        if (valid && !window.is_monitor_sized()) {
            state.entrySize = null;
            if ((!state.ratio || (!active && !state.active)) && !state.managed &&
                this._settings.get_boolean('lock-aspect-ratio'))
                state.ratio = frame.width / frame.height;
            correctAspect(window, state, frame);
        }
        if (active !== state.active) {
            this._setActive(window, state, active);
        } else if (!active && state.madeSticky) {
            // It stayed on all workspaces while it was tiled.
            this._syncAttributes(window, state);
        }
        if (state.browser)
            this._syncCorners(window, state, active);
        if (active)
            this._move(window, state, state.corner, !opening);
    }

    // A window can leave PiP temporarily (fullscreen, tiling) or permanently.
    // In both cases release its live resources. A closed window needs no restore.
    _setActive(window, state, active, restore = true) {
        state.active = active;
        this._syncScroll(active);
        if (active)
            state.corner = this._freeCorner(window, this._settings.get_string('corner'));
        else
            stopMotion(state);

        if (restore)
            this._syncAttributes(window, state);
        const hidden = active && this._settings.get_boolean('do-not-show-on-overview');
        this._overview.setHidden(window, hidden, restore);
        if (active)
            this._queueFocusRestore();
    }

    _syncAttributes(window, state) {
        const above = state.active && this._settings.get_boolean('always-on-top');
        const sticky = state.active && this._settings.get_boolean('always-on-all-workspaces');
        if (above && !window.is_above()) {
            state.madeAbove = true;
            window.make_above();
        } else if (!above && state.madeAbove) {
            state.madeAbove = false;
            window.unmake_above();
        }
        if (sticky && !window.is_on_all_workspaces()) {
            state.madeSticky = true;
            window.stick();
        } else if (!sticky && state.madeSticky && !(isTiled(window) && this._pip(window))) {
            // Tiling Assistant would let go of the window, so wait while we still manage it.
            state.madeSticky = false;
            window.unstick();
        }
    }

    _unwatchWindow(window, restore) {
        const tracked = this._tracked.get(window);
        const state = tracked.pip;
        tracked.pip = null;
        window.get_compositor_private()?.disconnectObject(this._signals);
        if (state.active || state.madeSticky)
            this._setActive(window, state, false, restore);
        setAspectLock(window, state, false);
        syncCorners(window, state, 0);
    }

    _settingChanged(key) {
        if (key === 'last-width')
            return;
        if (key === 'default-width' || key === 'custom-width' || key === 'remember-size') {
            this._settings.reset('last-width');
            return;
        }
        if (key === 'auto-pip-apps') {
            this._autoApps = new Set(this._settings.get_strv(key));
            for (const [window, state] of this._pipWindows()) {
                if (state.auto && !this._matchesAutoApp(window))
                    this._unwatchWindow(window, true);
            }
            for (const window of this._tracked.keys())
                this._watchWindow(window, false);
            return;
        }
        if (key === 'lock-aspect-ratio') {
            for (const [window, state] of this._pipWindows())
                this._syncAspectLock(window, state);
            return;
        }
        if (key === 'auto-pip-size') {
            for (const [window, state] of this._pipWindows()) {
                state.limit = this._settings.get_int(key);
                if (state.auto)
                    this._updateWindow(window);
            }
            return;
        }
        if (key === 'never-in-focus') {
            this._queueFocusRestore();
            return;
        }
        if (this._savingCorner && key === 'corner')
            return;
        for (const [window, state] of this._pipWindows()) {
            if (!state.active)
                continue;
            if (key === 'do-not-show-on-overview') {
                this._overview.setHidden(window, this._settings.get_boolean(key));
            } else if (key === 'rounded-corners' || key === 'corner-radius') {
                this._syncCorners(window, state, true);
            } else if (key === 'corner' || key === 'offset') {
                const corner = key === 'corner'
                    ? this._freeCorner(window, this._settings.get_string(key), 1, true) : state.corner;
                if (window !== this._grabbedWindow)
                    this._move(window, state, corner);
            } else {
                this._syncAttributes(window, state);
            }
        }
    }

    _move(window, state, corner, animate = true) {
        state.lastStep = 0;
        moveToCorner(window, state, corner, this._settings.get_int('offset'), animate);
    }

    _endGrab(window, op) {
        this._grabbedWindow = null;
        const tracked = this._tracked.get(window);
        if (!tracked)
            return;
        const { resizing, pip: state } = tracked;
        tracked.resizing = false;
        // Dragging a maximized window makes it float.
        if (tracked.shapeLater)
            this._queueShape(window, tracked);
        if (!state)
            return;

        if (resizing && state.browser && state.active && normalSize(window) &&
            this._settings.get_boolean('remember-size'))
            this._settings.set_int('last-width', window.get_frame_rect().width);
        if (state.active && isMove(op) && normalSize(window)) {
            const nearest = nearestCorner(window.get_work_area_current_monitor(), window.get_frame_rect());
            state.corner = this._freeCorner(window, nearest);
            // Only a drag changes the default. Leave other open players where they are.
            this._savingCorner = true;
            try {
                this._settings.set_string('corner', state.corner);
            } finally {
                this._savingCorner = false;
            }
        }
        this._updateWindow(window);
        this._queueFocusRestore();
    }

    _handlePiPScroll(event, actor) {
        if (event.type() !== Clutter.EventType.SCROLL ||
            Main.overview.visible || Main.modalCount || this._grabbedWindow ||
            global.stage.get_grab_actor() || (event.get_state() & POINTER_BUTTONS))
            return Clutter.EVENT_PROPAGATE;

        // A wheel notch can generate a smooth event and a discrete one at the
        // same timestamp. Consume the pair even when an instant move has already
        // put a different window under the pointer (Super+scroll changes workspaces).
        const wheel = event.get_scroll_source() === Clutter.ScrollSource.WHEEL;
        const now = event.get_time_us();
        if (wheel && this._wheelTime === now)
            return Clutter.EVENT_STOP;

        while (actor && !(actor instanceof Meta.WindowActor))
            actor = actor.get_parent();
        const window = actor?.get_meta_window();
        const state = this._pip(window);
        if (!state?.active || !containsPoint(window.get_frame_rect(), ...event.get_coords()))
            return Clutter.EVENT_PROPAGATE;

        const direction = event.get_scroll_direction();
        let step;
        if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [dx, dy] = event.get_scroll_delta();
            if (!dy || Math.abs(dx) >= Math.abs(dy)) {
                if (!dx && !dy)
                    state.lastSwipe = 0;
                return Clutter.EVENT_PROPAGATE;
            }
            step = Math.sign(dy);
            if (!wheel) {
                // Treat a touchpad swipe and its momentum as a single gesture.
                const repeat = state.lastSwipe && now - state.lastSwipe < 180_000;
                state.lastSwipe = now;
                if (repeat && state.lastStep === step)
                    return Clutter.EVENT_STOP;
            }
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            step = 1;
        } else if (direction === Clutter.ScrollDirection.UP) {
            step = -1;
        } else {
            return Clutter.EVENT_PROPAGATE;
        }

        if (wheel)
            this._wheelTime = now;
        if (state.timeline && state.lastStep === step)
            return Clutter.EVENT_STOP;
        const current = state.timeline ? state.corner :
            nearestCorner(window.get_work_area_current_monitor(), window.get_frame_rect());
        this._move(window, state, this._freeCorner(window, rotateCorner(current, step), step));
        state.lastStep = step;
        return Clutter.EVENT_STOP;
    }

    _queueFocusRestore() {
        if (this._focusRestoreId || !this._settings.get_boolean('never-in-focus') ||
            !this._pip(global.display.focus_window)?.active)
            return;

        // Mutter is still changing the focus. Return it before the next key press is handled.
        this._focusRestoreId = GLib.idle_add_once(GLib.PRIORITY_HIGH, () => {
            this._focusRestoreId = 0;
            this._restoreFocus();
        });
    }

    _restoreFocus() {
        const pip = global.display.focus_window;
        if (!this._settings.get_boolean('never-in-focus') || this._grabbedWindow === pip ||
            !this._pip(pip)?.active)
            return;

        // Wayland clients request an edge resize *after* receiving the press.
        // Returning focus in that gap can give Chrome's main window the PiP
        // dimensions. A plain click has no grab-op-end, so recheck on release.
        if (global.get_pointer()[2] & POINTER_BUTTONS) {
            this._focusRestoreId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 16, () => {
                this._focusRestoreId = 0;
                this._queueFocusRestore();
            });
            return;
        }

        const workspace = global.workspace_manager.get_active_workspace();
        const nextWindow = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, workspace)
            .find(window => !this._pip(window)?.active && !window.minimized &&
                window.located_on_workspace(workspace));
        const timestamp = global.display.get_current_time();
        if (nextWindow)
            nextWindow.focus(timestamp);
        else
            global.display.unset_input_focus(timestamp);
    }

    // Without the native hook, a Clutter filter sees every input event.
    // Keep either path connected only while a PiP can receive scrolls.
    _syncScroll(active) {
        if (!active) {
            for (const [, state] of this._pipWindows()) {
                if (state.active)
                    return;
            }
            this._disconnectScroll();
        } else if (!this._stopScroll) {
            if (GObject.signal_lookup('pip-before-client-scroll', Clutter.Stage.$gtype)) {
                const id = global.stage.connect('pip-before-client-scroll',
                    (_stage, event, actor) => this._handlePiPScroll(event, actor));
                this._stopScroll = () => global.stage.disconnect(id);
            } else {
                const id = Clutter.event_add_filter(null,
                    (event, actor) => this._handlePiPScroll(event, actor));
                this._stopScroll = () => Clutter.event_remove_filter(id);
            }
        }
    }

    _disconnectScroll() {
        this._stopScroll?.();
        this._stopScroll = null;
        this._wheelTime = null;
    }

    disable() {
        this._signals.destroy();
        if (this._focusRestoreId)
            GLib.Source.remove(this._focusRestoreId);
        for (const window of this._tracked.keys())
            this._forgetWindow(window, true);
        this._overview.destroy();
        this._overview = null;
        this._grabbedWindow = null;
        this._signals = null;
        this._settings = null;
    }
}
