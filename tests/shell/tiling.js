import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { assert, delay, until, launch, checkCorner, checkRatio } from './helpers.js';

// Tiling Assistant decides about the windows it has placed
export async function checkTiling(manager) {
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
    manager._settings.set_strv('auto-pip-apps', ['org.example.PipTest.desktop']);
    await delay(500);
    assert(other.is_on_all_workspaces(), 'Small window did not become PiP');
    await tile(other);
    manager._settings.set_int('auto-pip-size', 15);
    await untile(other);
    assert(!other.is_on_all_workspaces(), 'Too large for PiP but still on all workspaces');
    manager._settings.reset('auto-pip-size');
    manager._settings.reset('auto-pip-apps');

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

    const { pointer, keyboard, now } = manager._input;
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
    assert(manager._settings.get_string('corner') === 'bottom-right', 'Tiling changed the saved corner');
    console.log('PiP test passed PiP tiled by dragging');
}
