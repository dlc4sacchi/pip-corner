import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { cornerPosition } from './placement.js';

export function prefersReducedMotion() {
    return St.ReducedMotion && St.Settings.get().reduced_motion === St.ReducedMotion.REDUCE;
}

export function stopMotion(state) {
    state.timeline?.stop();
    state.timeline = null;
}

export function moveToCorner(window, state, corner, offset, animate = true) {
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
export function resizeWindow(window, state, target) {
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
    let animating = false;
    const stop = state.stopResize = () => {
        if (state.stopResize !== stop)
            return;
        state.stopResize = null;
        if (timeoutId)
            GLib.Source.remove(timeoutId);
        before.destroy();
        // A refusal never touched the actor. Leave unrelated Shell transitions alone.
        if (animating) {
            for (const property of ['scale-x', 'scale-y', 'translation-x', 'translation-y'])
                actor.remove_transition(property);
            actor.set({ scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0 });
        }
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
        animating = true;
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
