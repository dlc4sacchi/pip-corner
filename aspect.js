import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import { aspectSize, autoPiPLimit, fitsAutoPiP } from './placement.js';

export function normalSize(window) {
    return !window.is_fullscreen() &&
        !window.maximized_horizontally && !window.maximized_vertically;
}

function frameLimit(window, limit, fallback) {
    if (!limit?.[0])
        return fallback;
    // Wayland size hints include the client's invisible resize handles.
    const [, width, height] = limit;
    const rect = window.get_buffer_rect();
    rect.width = width;
    rect.height = height;
    return window.client_rect_to_frame_rect(rect);
}

function constrainedSize(window, state, frame, gravity) {
    const area = window.get_work_area_current_monitor();
    if (state.auto && !fitsAutoPiP(area, frame, state.active, state.limit))
        return null;

    if (Math.abs(frame.width - frame.height * state.ratio) <= 0.5 * Math.max(1, state.ratio))
        return null;

    const min = frameLimit(window, window.get_min_size?.(), { width: 1, height: 1 });
    const clientMax = frameLimit(window, window.get_max_size?.(), area);
    const limit = state.auto ? autoPiPLimit(state.limit, true) : 100;
    const max = {
        width: Math.min(clientMax.width, Math.floor(area.width * limit / 100)),
        height: Math.min(clientMax.height, Math.floor(area.height * limit / 100)),
    };
    const current = state.previous ?? window.get_frame_rect();
    let axis;
    if (gravity === Meta.Gravity.WEST || gravity === Meta.Gravity.EAST)
        axis = 'width';
    else if (gravity === Meta.Gravity.NORTH || gravity === Meta.Gravity.SOUTH)
        axis = 'height';
    else if (state.resizing)
        axis = 'corner';
    else if (frame.height === current.height)
        axis = 'width';
    else if (frame.width === current.width)
        axis = 'height';
    else if (!window.get_min_size)
        axis = frame.width > frame.height * state.ratio ? 'width' : 'height';

    return aspectSize(frame, state.ratio, axis, min, max, state.resizing);
}

// Constrain the proposed frame before Mutter configures the client. A second
// move_resize_frame from size-changed would fight the grab and flash black bars.
const AspectConstraint = Meta.ExternalConstraintInfo?.prototype.set_rect && GObject.registerClass({
    Implements: [Meta.ExternalConstraint],
}, class PipAspectConstraint extends GObject.Object {
    vfunc_constrain(window, info) {
        const state = this.state;
        if (!(info.flags & Meta.ExternalConstraintFlags.RESIZE) ||
            !state.ratio || !normalSize(window))
            return false;

        const frame = info.new_rect;
        const gravity = info.resize_gravity;
        const size = constrainedSize(window, state, frame, gravity);
        if (!size || (frame.width === size.width && frame.height === size.height))
            return false;

        const rect = frame.copy();
        // Keep the side opposite the pointer fixed.
        const { EAST, NORTH_EAST, SOUTH_EAST, SOUTH, SOUTH_WEST } = Meta.Gravity;
        if ([EAST, NORTH_EAST, SOUTH_EAST].includes(gravity))
            rect.x += frame.width - size.width;
        if ([SOUTH, SOUTH_WEST, SOUTH_EAST].includes(gravity))
            rect.y += frame.height - size.height;
        rect.width = size.width;
        rect.height = size.height;
        if (!state.active)
            state.entrySize = size;
        info.set_rect(rect);
        return true;
    }
});

export function setAspectLock(window, state, enabled) {
    if (!enabled) {
        if (state.constraint)
            window.remove_external_constraint(state.constraint);
        state.constraint = null;
        state.ratio = null;
        state.entrySize = null;
        if (state.correctionId) {
            global.compositor.get_laters().remove(state.correctionId);
            state.correctionId = 0;
        }
        state.previous = null;
        state.request = null;
        return;
    }
    const frame = window.get_frame_rect();
    if (normalSize(window) && frame.width > 0 && frame.height > 0)
        state.ratio = frame.width / frame.height;
    if (!AspectConstraint)
        state.previous = frame;
    else {
        state.constraint = new AspectConstraint();
        state.constraint.state = state;
        window.add_external_constraint(state.constraint);
    }
}

// Older Mutter versions lack a writable constraint. Correct after the grab or a client
// resize, and never retry a size the client couldn't accept.
export function correctAspect(window, state, frame) {
    if (AspectConstraint || !state.ratio || !window.allows_resize())
        return;
    const size = constrainedSize(window, state, frame);
    state.previous = frame;
    if (!size) {
        state.request = null;
        return;
    }
    if (state.request?.width === size.width && state.request.height === size.height)
        return;
    state.request = size;
    if (state.correctionId)
        return;

    // Let Wayland finish committing the current buffer before requesting another.
    state.correctionId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
        state.correctionId = 0;
        if (state.request && normalSize(window) && !state.resizing) {
            const { x, y } = window.get_frame_rect();
            window.move_resize_frame(true, x, y, state.request.width, state.request.height);
        }
        return GLib.SOURCE_REMOVE;
    });
}
