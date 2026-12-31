import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { Extension, InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';
import { TransientSignalHolder } from 'resource:///org/gnome/shell/misc/signalTracker.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Workspace } from 'resource:///org/gnome/shell/ui/workspace.js';
import { WorkspaceThumbnail } from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import {
    correctAspect, fitWindow, followApp, isTiled, normalSize, setAspectLock, shapedFrame, unfollowApp,
} from './aspect.js';
import { syncCorners } from './corners.js';
import { CORNERS, cornerPosition, fitsAutoPiP, nearestCorner, rotateCorner } from './placement.js';
import { isPiPTitle } from './titles.js';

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

function prefersReducedMotion() {
    return St.ReducedMotion && St.Settings.get().reduced_motion === St.ReducedMotion.REDUCE;
}

function stopMotion(state) {
    state.timeline?.stop();
    state.timeline = null;
}

function clearOverviewClone(state) {
    state.overviewClone?.destroy();
    state.overviewClone = null;
}

function moveToCorner(window, state, corner, offset, animate = true) {
    stopMotion(state);
    state.corner = corner;
    const frame = window.get_frame_rect();
    if (!frame.width || !frame.height)
        return;

    const area = window.get_work_area_current_monitor();
    const target = cornerPosition(corner, offset, area, frame);
    const dx = target.x - frame.x;
    const dy = target.y - frame.y;
    const distance = Math.hypot(dx, dy);
    if (!distance)
        return;

    const actor = window.get_compositor_private();
    const settings = St.Settings.get();
    if (!animate || !actor?.mapped || !settings.enable_animations || prefersReducedMotion() || distance < 2) {
        window.move_frame(true, target.x, target.y);
        return;
    }

    // Follow the compositor clock. Moving the real frame keeps input and shadows
    // aligned, even if a drag interrupts the slide or Shell is animating a map.
    const duration = Math.min(350, 130 + 6 * Math.sqrt(distance));
    const timeline = Clutter.Timeline.new_for_actor(actor,
        Math.max(1, Math.round(duration * settings.slow_down_factor)));
    state.timeline = timeline;
    timeline.set_progress_mode(Clutter.AnimationMode.EASE_IN_OUT_SINE);
    let lastX = frame.x;
    let lastY = frame.y;
    timeline.connect('new-frame', () => {
        const progress = timeline.get_progress();
        const x = Math.round(frame.x + dx * progress);
        const y = Math.round(frame.y + dy * progress);
        if (x !== lastX || y !== lastY) {
            lastX = x;
            lastY = y;
            window.move_frame(true, x, y);
        }
    });
    timeline.connect('completed', () => {
        state.timeline = null;
    });
    timeline.start();
}

// Go from one shape to another in the compositor, like Shell does for maximizing. The app
// draws just once in the new size, so the motion stays smooth while it loads a video.
function resizeWindow(window, state, target) {
    const actor = window.get_compositor_private();
    const from = window.get_frame_rect();
    const move = () =>
        window.move_resize_frame(true, target.x, target.y, target.width, target.height);
    state.stopResize?.();
    if (!actor?.mapped || Main.overview.visible || prefersReducedMotion() ||
        !St.Settings.get().enable_animations) {
        move();
        return;
    }

    const before = new St.Widget({ content: actor.paint_to_content(from) });
    before.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);
    before.set_position(from.x, from.y);
    before.set_size(from.width, from.height);
    let timeoutId = 0;
    const stop = state.stopResize = () => {
        if (state.stopResize !== stop)
            return;
        state.stopResize = null;
        if (timeoutId)
            GLib.Source.remove(timeoutId);
        before.destroy();
        actor.remove_all_transitions();
        actor.set({ scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0 });
    };
    // The app can refuse.
    timeoutId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 1000, () => {
        timeoutId = 0;
        stop();
    });
    actor.connectObject('destroy', stop, before);
    window.connectObject('size-changed', () => {
        window.disconnectObject(before);
        GLib.Source.remove(timeoutId);
        timeoutId = 0;
        const to = window.get_frame_rect();
        const scaleX = to.width / from.width;
        const scaleY = to.height / from.height;
        const motion = { duration: 250, mode: Clutter.AnimationMode.EASE_OUT_QUAD };
        actor.get_parent().insert_child_above(before, actor);
        before.ease({ x: to.x, y: to.y, scale_x: scaleX, scale_y: scaleY, opacity: 0, ...motion });
        actor.set({
            scale_x: 1 / scaleX,
            scale_y: 1 / scaleY,
            translation_x: from.x - to.x,
            translation_y: from.y - to.y,
        });
        actor.ease({
            scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0, ...motion, onStopped: stop,
        });
    }, before);
    move();
}

export default class PipCorner extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._windows = new Map();
        // Any window may ask to keep a shape, or turn into PiP and back.
        this._tracked = new Map();
        this._autoApps = new Set(this._settings.get_strv('auto-pip-apps'));
        this._focusRestoreId = 0;
        this._grabbedWindow = null;
        this._savingCorner = false;
        this._wheelTime = null;
        this._signals = new TransientSignalHolder();
        this._injections = new InjectionManager();
        this._installOverviewFilters();

        this._settings.connectObject('changed', (_settings, key) => this._settingChanged(key),
            this._signals);
        global.display.connectObject(
            'notify::focus-window', () => this._queueFocusRestore(),
            'grab-op-begin', (_display, window, op) => {
                this._grabbedWindow = window;
                const state = this._windows.get(window);
                const tracked = this._tracked.get(window);
                if (tracked) {
                    tracked.resizing = !isMove(op);
                    tracked.stopResize?.();
                }
                if (state) {
                    state.resizing = !isMove(op);
                    stopMotion(state);
                }
            },
            // After a tiling extension has placed the dragged window
            'grab-op-end', (_display, window, op) => this._endGrab(window, op),
            GObject.ConnectFlags.AFTER,
            'window-entered-monitor', (_display, _monitor, window) => {
                const state = this._windows.get(window);
                if (state?.active && this._grabbedWindow !== window)
                    state.corner = this._freeCorner(window, state.corner);
                this._updateWindow(window);
            },
            'workareas-changed', () => {
                for (const window of this._windows.keys())
                    this._updateWindow(window);
            }, this._signals);
        global.workspace_manager.connectObject('workspace-switched',
            () => this._queueFocusRestore(), this._signals);
        // Place before the first paint so Shell's own opening animation starts in the corner.
        global.window_manager.connectObject('map', (_wm, actor) =>
            this._addWindow(actor.get_meta_window(), true), this._signals);

        // Shell can shut down without disabling extensions first.
        global.connectObject('shutdown', () => this._syncScroll(false), this._signals);
        for (const actor of global.get_window_actors())
            this._addWindow(actor.get_meta_window(), false);
        this._queueFocusRestore();
    }

    _addWindow(window, opening) {
        if (!window || window.get_window_type() !== Meta.WindowType.NORMAL || this._tracked.has(window))
            return;

        // A window can already be small when the screen is unlocked.
        const tracked = { owner: new GObject.Object(), small: isPiPTitle(window.get_title()), home: null };
        this._tracked.set(window, tracked);
        followApp(window, tracked, previous => {
            const state = this._windows.get(window);
            if (state && state.managed !== tracked.managed) {
                setAspectLock(window, state, false);
                this._syncAspectLock(window, state);
                this._syncCorners(window, state, state.active);
            }
            // An app that just started asking may still be busy with its own size.
            if (tracked.ratio && tracked.ratio !== previous)
                this._queueShape(window, tracked, previous ? 0 : 300);
        });
        const restored = () => {
            tracked.stopResize?.();
            this._queueShape(window, tracked, 300);
            this._updateWindow(window);
        };
        window.connectObject(
            'notify::title', () => this._titleChanged(window, tracked),
            // Tiling extensions don't announce that they let go of a window.
            'size-changed', () => {
                if (tracked.shapeLater && normalSize(window) && this._grabbedWindow !== window)
                    return restored();
                const state = this._windows.get(window);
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
        if (this._windows.has(window))
            this._unwatchWindow(window, restore);
        const tracked = this._tracked.get(window);
        this._tracked.delete(window);
        this._stopWaiting(window, tracked);
        if (tracked.shapeId)
            GLib.Source.remove(tracked.shapeId);
        tracked.stopResize?.();
        window.disconnectObject(tracked.owner);
        unfollowApp(window, tracked);
    }

    // Give a window the shape its app asks for, unless something else decides its size.
    _queueShape(window, tracked, delay) {
        if (!tracked.ratio)
            return;
        if (tracked.shapeId)
            GLib.Source.remove(tracked.shapeId);
        tracked.shapeId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, delay, () => {
            tracked.shapeId = 0;
            tracked.shapeLater = this._grabbedWindow === window || !normalSize(window);
            if (!tracked.ratio || tracked.small || tracked.waitId || tracked.shapeLater ||
                this._windows.get(window)?.active || !window.allows_resize())
                return;
            const target = shapedFrame(window, tracked.ratio);
            if (target)
                resizeWindow(window, tracked, target);
        });
    }

    _titleChanged(window, tracked) {
        const small = isPiPTitle(window.get_title());
        if (small === tracked.small)
            return;

        tracked.small = small;
        tracked.inPlace = small;
        tracked.stopResize?.();
        if (small)
            tracked.home = normalSize(window) ? window.get_frame_rect() : null;
        if (this._windows.has(window))
            this._unwatchWindow(window, true);

        // Moving a window while its app changes the size can bring the old size back.
        this._stopWaiting(window, tracked);
        const resized = () => {
            const { home } = tracked;
            this._stopWaiting(window, tracked);
            // Also give back the size. Growing apps can pass through a smaller one first.
            if (!small && home && normalSize(window))
                window.move_resize_frame(true, home.x, home.y, home.width, home.height);
            this._watchWindow(window, false);
            // The app may have changed its shape in the meantime.
            this._queueShape(window, tracked, 300);
        };
        tracked.resizedId = window.connect('size-changed', resized);
        tracked.waitId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 200, () => {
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
        if (this._windows.has(window))
            return;

        const auto = !this._tracked.get(window).small && !hasPiPClass(window);
        if (auto && !this._matchesAutoApp(window))
            return;

        const state = { auto, active: false, madeAbove: false, madeSticky: false };
        state.limit = this._settings.get_int('auto-pip-size');
        this._windows.set(window, state);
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
        for (const [other, state] of this._windows) {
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
        const state = this._windows.get(window);
        if (!state || this._grabbedWindow === window)
            return;

        const frame = window.get_frame_rect();
        const area = window.get_work_area_current_monitor();
        const valid = normalSize(window) && frame.width > 0 && frame.height > 0;
        if (!valid && state.active)
            state.entrySize = frame;
        // Fitting the ratio at a player's minimum size can take a qualifying
        // resize just past the entry threshold. Use the usual exit tolerance.
        const entering = state.entrySize?.width === frame.width && state.entrySize.height === frame.height;
        const active = valid && (!state.auto ||
            fitsAutoPiP(area, frame, state.active || entering, state.limit));
        // On unfullscreen, notify::fullscreen precedes the restored Wayland buffer.
        if (valid && !window.is_monitor_sized()) {
            state.entrySize = null;
            if ((!state.ratio || (!active && !state.active)) && !state.managed &&
                this._settings.get_boolean('lock-aspect-ratio'))
                state.ratio = frame.width / frame.height;
            correctAspect(window, state, frame);
        }
        if (active !== state.active) {
            state.active = active;
            this._syncScroll();
            if (active)
                state.corner = this._freeCorner(window, this._settings.get_string('corner'));
            this._syncAttributes(window, state);
            if (this._settings.get_boolean('do-not-show-on-overview'))
                this._refreshOverview(window, active);
            if (active) {
                this._queueFocusRestore();
            } else {
                stopMotion(state);
                clearOverviewClone(state);
            }
        } else if (!active && state.madeSticky) {
            // It stayed on all workspaces while it was tiled.
            this._syncAttributes(window, state);
        }
        if (state.browser)
            this._syncCorners(window, state, active);
        if (active)
            this._move(window, state, state.corner, !opening);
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
        } else if (!sticky && state.madeSticky && !(isTiled(window) && this._windows.has(window))) {
            // Tiling Assistant would let go of the window, so wait while we still manage it.
            state.madeSticky = false;
            window.unstick();
        }
    }

    _unwatchWindow(window, restore) {
        const state = this._windows.get(window);
        this._windows.delete(window);
        if (state.active)
            this._syncScroll();
        window.get_compositor_private()?.disconnectObject(this._signals);
        stopMotion(state);
        clearOverviewClone(state);
        setAspectLock(window, state, false);
        syncCorners(window, state, 0);
        if (restore) {
            const { active } = state;
            state.active = false;
            this._syncAttributes(window, state);
            if (active && this._settings.get_boolean('do-not-show-on-overview'))
                this._refreshOverview(window, false);
        }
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
            for (const [window, state] of this._windows) {
                if (state.auto && !this._matchesAutoApp(window))
                    this._unwatchWindow(window, true);
            }
            for (const window of this._tracked.keys())
                this._watchWindow(window, false);
            return;
        }
        if (key === 'lock-aspect-ratio') {
            for (const [window, state] of this._windows)
                this._syncAspectLock(window, state);
            return;
        }
        if (key === 'auto-pip-size') {
            for (const [window, state] of this._windows) {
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
        for (const [window, state] of this._windows) {
            if (!state.active)
                continue;
            if (key === 'do-not-show-on-overview') {
                clearOverviewClone(state);
                this._refreshOverview(window, this._settings.get_boolean(key));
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
        if (tracked) {
            tracked.resizing = false;
            // Dragging a maximized window makes it float.
            if (tracked.shapeLater)
                this._queueShape(window, tracked, 300);
        }
        const state = this._windows.get(window);
        if (!state)
            return;

        if (state.resizing && state.browser && state.active && normalSize(window) &&
            this._settings.get_boolean('remember-size'))
            this._settings.set_int('last-width', window.get_frame_rect().width);
        state.resizing = false;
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
        const state = this._windows.get(window);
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
            !this._windows.get(global.display.focus_window)?.active)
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
            !this._windows.get(pip)?.active)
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
            .find(window => !this._windows.get(window)?.active && !window.minimized &&
                window.located_on_workspace(workspace));
        const timestamp = global.display.get_current_time();
        if (nextWindow)
            nextWindow.focus(timestamp);
        else
            global.display.unset_input_focus(timestamp);
    }

    _installOverviewFilters() {
        const hidden = window => this._windows.get(window)?.active &&
            this._settings.get_boolean('do-not-show-on-overview');
        this._injections.overrideMethod(Workspace.prototype, '_isOverviewWindow',
            original => function (window) {
                return !hidden(window) && original.call(this, window);
            });
        this._injections.overrideMethod(WorkspaceThumbnail.prototype, '_isOverviewWindow',
            original => function (actor) {
                return !hidden(actor.get_meta_window()) && original.call(this, actor);
            });

        // Shell hides the entire desktop at the start of Overview. Filtered
        // windows have no workspace preview to animate in its place.
        this._overviewAdjustment = Main.overview._overview?.controls?._stateAdjustment;
        if (this._overviewAdjustment) {
            const sync = () => this._syncOverviewFade();
            this._overviewAdjustment.connectObject('notify::value', sync, this._signals);
            Main.overview.connectObject('showing', sync, 'hidden', sync, this._signals);
        }
    }

    _syncOverviewFade() {
        if (!this._settings.get_boolean('do-not-show-on-overview'))
            return;

        // Follow the same progress for keyboard activation, swipes and reversals.
        // At the desktop and in the settled Overview there is no extra actor.
        const progress = this._overviewAdjustment.value;
        const scale = prefersReducedMotion() ? 1 : 1 - 0.12 * progress;
        const workspace = global.workspace_manager.get_active_workspace();
        for (const [window, state] of this._windows) {
            if (!Main.overview.visible || progress >= 1 || !state.active ||
                !window.showing_on_its_workspace() ||
                !window.located_on_workspace(workspace)) {
                clearOverviewClone(state);
                continue;
            }

            if (!state.overviewClone) {
                const source = window.get_compositor_private();
                if (!source?.visible)
                    continue;
                const clone = new Clutter.Clone({ source, reactive: false });
                // A corner slide can still be in progress when Overview opens.
                for (const axis of ['x', 'y'])
                    source.bind_property(axis, clone, axis, GObject.BindingFlags.SYNC_CREATE);
                clone.set_pivot_point(0.5, 0.5);
                Main.layoutManager.overviewGroup.add_child(clone);
                state.overviewClone = clone;
            }
            const clone = state.overviewClone;
            clone.opacity = Math.round(255 * (1 - progress));
            clone.set_scale(scale, scale);
        }
    }

    _refreshOverview(window, hide) {
        // Update only existing previews. Synthetic workspace events also affect
        // unrelated extensions and cause visible remove/add flicker.
        if (!Main.overview.visible || Main.overview.closing)
            return;
        const visit = actor => {
            if (actor instanceof Workspace || actor instanceof WorkspaceThumbnail) {
                if (hide)
                    actor._doRemoveWindow(window);
                else
                    actor._doAddWindow(window);
                return;
            }
            for (const child of actor.get_children())
                visit(child);
        };
        visit(Main.layoutManager.overviewGroup);
    }

    // Without the native hook, a Clutter filter sees every input event.
    // Keep either path connected only while a PiP can receive scrolls.
    _syncScroll(active = [...this._windows.values()].some(state => state.active)) {
        if (!active) {
            this._stopScroll?.();
            this._stopScroll = null;
            this._wheelTime = null;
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

    disable() {
        this._signals.destroy();
        this._overviewAdjustment = null;
        if (this._focusRestoreId)
            GLib.Source.remove(this._focusRestoreId);
        this._injections.clear();
        for (const window of this._tracked.keys())
            this._forgetWindow(window, true);
        this._grabbedWindow = null;
        this._signals = null;
        this._settings = null;
    }
}
