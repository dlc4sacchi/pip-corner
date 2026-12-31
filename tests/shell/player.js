import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import { assert, delay, until, launch, checkCorner, checkRatio } from './helpers.js';

// An app that asks for a shape, and turns its open window into picture-in-picture
export async function checkPlayer(manager) {
    const player = await launch('Player', 'org.example.PipVideo');
    const tell = name => Gio.DBusActionGroup.get(Gio.DBus.session, player.get_gtk_unique_bus_name(),
        player.get_gtk_window_object_path()).activate_action(name, null);
    player.move_frame(true, 300, 250);
    await delay(300);
    assert(!player.is_above(), 'A normal window was treated as PiP');
    if (Meta.ExternalConstraintInfo?.prototype.set_rect) {
        const sizes = await manager.resizeDrag(player, 'right', 96, 0);
        assert(sizes.every(([w, h]) => Math.abs(h - w * 9 / 16) <= 0.6),
            'Requested shape was lost ' + JSON.stringify(sizes));
        tell('free');
        await delay(200);
        const { height } = player.get_frame_rect();
        await manager.resizeDrag(player, 'right', 64, 0);
        assert(player.get_frame_rect().height === height, 'Shape kept without a request');
        // A newly requested shape waits for the player's own size to settle.
        // Withdraw it before that delay expires, while the window is still wide.
        const tracked = manager._tracked.get(player);
        const freeFrame = player.get_frame_rect();
        tell('square');
        await until(() => tracked.shapeId, 'Shape request was not queued');
        tell('free');
        await until(() => !tracked.ratio, 'Shape request was not withdrawn');
        assert(!tracked.shapeId && !tracked.shapeLater, 'Withdrawn shape still scheduled');
        await delay(400);
        assert(freeFrame.equal(player.get_frame_rect()), 'Withdrawn shape applied');
        tell('shaped');
        await delay(750);
        console.log('PiP test passed cancelled player shape and subsequent resize');
    }
    await checkRefusedResize(player, tell, manager);
    await checkShape(player, tell);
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
    manager.disable();
    assert(!player.is_above(), 'Disabling left PiP above');
    manager.enableWithoutTests();
    await delay(300);
    assert(player.is_above(), 'PiP lost after enabling again');
    tell('normal');
    await delay(500);
    assert(player.get_frame_rect().width === 320, 'Window did not grow back');
    assert(!player.is_above() && !player.is_on_all_workspaces(), 'PiP attributes stayed');
    player.delete(global.get_current_time());
    await until(() => !manager._tracked.has(player), 'Closed window still tracked');
    console.log('PiP test passed requested shape, PiP by title and back');
}

// The next video has another shape
async function checkShape(player, tell) {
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

// A refusal must expire without retrying or cancelling Shell's other transitions.
async function checkRefusedResize(player, tell, manager) {
    const actor = player.get_compositor_private();
    const before = player.get_frame_rect();
    const tracked = manager._tracked.get(player);
    let requests = 0;
    player.move_resize_frame = () => requests++;
    try {
        actor.ease({ opacity: 230, duration: 5000 });
        const fade = actor.get_transition('opacity');
        assert(fade, 'No independent opacity transition');
        tell('square');
        await until(() => requests > 0, 'No resize requested');
        await until(() => !tracked.stopResize, 'Refused resize failed to expire');
        assert(requests === 1 && before.equal(player.get_frame_rect()), 'Retried a refused resize');
        assert(actor.get_transition('opacity') === fade, 'Cancelled an unrelated transition');
    } finally {
        delete player.move_resize_frame;
        actor.remove_transition('opacity');
        actor.opacity = 255;
    }
    tell('shaped');
    await delay(450);
    console.log('PiP test passed resize refusal and independent Shell animation');
}
