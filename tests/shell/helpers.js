import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

export function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

export function delay(ms) {
    return new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));
}

export async function until(predicate, message) {
    for (let i = 0; i < 260; i++) {
        if (predicate())
            return;
        await delay(25);
    }
    throw new Error(message);
}

export async function launch(title, id) {
    Gio.Subprocess.new(['gjs', '-m', GLib.get_home_dir() + '/window.js', title, id], Gio.SubprocessFlags.NONE);
    const find = () => global.get_window_actors().map(actor => actor.get_meta_window())
        .find(window => window.get_title() === title);
    await until(find, 'Missing window ' + title);
    await delay(400);
    return find();
}

export function checkCorner(window, corner, offset = 20) {
    const frame = window.get_frame_rect();
    const area = window.get_work_area_current_monitor();
    const x = area.x + (corner.endsWith('left') ? offset : area.width - frame.width - offset);
    const y = area.y + (corner.startsWith('top') ? offset : area.height - frame.height - offset);
    assert(frame.x === x && frame.y === y,
        `${corner} expected ${x},${y} got ${frame.x},${frame.y}`);
}

export async function checkSlide(window, action, corner, offset = 20) {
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

export function checkRatio(window, ratio) {
    const { width, height } = window.get_frame_rect();
    assert(Math.abs(width - height * ratio) <= Math.max(1, ratio) * 0.6,
        `Expected aspect ratio ${ratio}, got ${width}×${height}`);
}

export async function checkCorners(window, rounded, inset = 0) {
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

export function createInput() {
    const seat = global.stage.get_context().get_backend().get_default_seat();
    const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const now = GLib.get_monotonic_time;
    return {
        pointer,
        now,
        async hover(window) {
            const frame = window.get_frame_rect();
            pointer.notify_absolute_motion(now(), frame.x + 120, frame.y + 80);
            await delay(80);
            assert(window.has_pointer(), 'Pointer missed PiP');
        },
        wheel: direction => pointer.notify_discrete_scroll(now(), direction, Clutter.ScrollSource.WHEEL),
        keyboard: seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE),
    };
}
