export const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

export function nearestCorner(area, frame) {
    const left = frame.x + frame.width / 2 < area.x + area.width / 2;
    const top = frame.y + frame.height / 2 < area.y + area.height / 2;
    if (top)
        return left ? 'top-left' : 'top-right';
    return left ? 'bottom-left' : 'bottom-right';
}

export function rotateCorner(corner, step) {
    return CORNERS[(CORNERS.indexOf(corner) + step + CORNERS.length) % CORNERS.length];
}

export function cornerPosition(corner, offset, area, frame) {
    // When space is tight, shrink both margins equally and keep the title bar reachable.
    function position(origin, available, farEdge) {
        const space = Math.max(0, available);
        const margin = Math.min(offset, Math.floor(space / 2));
        return origin + (farEdge ? space - margin : margin);
    }

    return {
        x: position(area.x, area.width - frame.width, corner.endsWith('right')),
        y: position(area.y, area.height - frame.height, corner.startsWith('bottom')),
    };
}

export function autoPiPLimit(percent, active) {
    return percent + (active ? 5 : 0);
}

export function fitsAutoPiP(area, frame, active, percent) {
    // Hysteresis keeps a resize near the threshold from toggling PiP repeatedly.
    const limit = autoPiPLimit(percent, active);
    return frame.width > 0 && frame.height > 0 &&
        frame.width * 100 <= area.width * limit && frame.height * 100 <= area.height * limit;
}

// An edge drag drives just one dimension. For a corner, project the pointer
// onto the ratio line so crossing the diagonal never switches the driving axis.
export function aspectSize(frame, ratio, axis, min, max, centered = false) {
    const low = Math.max(1, min.height, Math.max(1, min.width) / ratio);
    const high = Math.min(max.height, max.width / ratio);
    if (low > high)
        return null;

    let height;
    if (axis === 'width')
        height = frame.width / ratio;
    else if (axis === 'height')
        height = frame.height;
    else if (axis === 'corner')
        height = (frame.width * ratio + frame.height) / (ratio * ratio + 1);
    else
        height = Math.min(frame.height, frame.width / ratio);

    // On an edge drag Mutter grows the perpendicular axis symmetrically,
    // rounding odd deltas up. Choose the nearest pair before sending the size.
    if (centered && axis === 'width')
        height = frame.height + 2 * Math.round((height - frame.height) / 2);
    if (centered && axis === 'height')
        height = (frame.width + 2 * Math.round((height * ratio - frame.width) / 2)) / ratio;
    height = Math.max(low, Math.min(high, height));
    // Round one dimension first. Rounding both independently can give
    // different answers when Mutter validates the same proposal again.
    const roundWidthFirst = centered && axis !== 'corner' ? axis === 'height' : ratio >= 1;
    // Rounding must not step over a limit. The margin absorbs floating-point noise.
    const round = (value, scale) => Math.min(Math.floor(high * scale + 1e-6),
        Math.max(Math.ceil(low * scale - 1e-6), Math.round(value * scale)));
    if (roundWidthFirst) {
        const width = round(height, ratio);
        return { width, height: Math.round(width / ratio) };
    }
    height = round(height, 1);
    return { width: Math.round(height * ratio), height };
}
