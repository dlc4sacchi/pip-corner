import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { assert, delay, until, launch, checkCorner, checkCorners } from './helpers.js';

export async function checkDisplays(manager) {
    const workspace = global.workspace_manager.get_active_workspace();
    const area = i => workspace.get_work_area_for_monitor(i);
    const geometry = i => global.display.get_monitor_geometry(i);
    const dock = Main.extensionManager.lookup('dash-to-dock@micxgx.gmail.com').stateObj
        .getSettings('org.gnome.shell.extensions.dash-to-dock');
    manager._settings.set_int('offset', 0);
    manager._settings.set_string('corner', 'bottom-left');
    manager._input.pointer.notify_absolute_motion(manager._input.now(), 500, 300);
    await delay(200);
    const one = await launch('Picture-in-Picture', 'org.example.PipPlayer');
    const two = await launch('Bild im Bild', 'org.example.PipGerman');
    assert(geometry(0).width === 3840 && geometry(1).width === 1920, 'Expected 4K and 1920px');
    for (const scale of [1, 1.5, 2, 1.25]) {
        if (scale !== 1) {
            const config = Gio.Subprocess.new(['gdctl', 'set', '-L', '-M', 'Meta-0', '--primary',
                '--scale', String(scale), '-L', '-M', 'Meta-1', '--scale', '1', '--right-of', 'Meta-0'],
            Gio.SubprocessFlags.NONE);
            await new Promise(resolve => config.wait_async(null, resolve));
            assert(config.get_successful(), 'Could not set scale ' + scale);
        }
        await until(() => geometry(0).width === 3840 / scale && geometry(1).width === 1920 &&
            area(0).x > 0 && area(1).x > geometry(1).x, 'Dock did not reserve space on both displays');
        await delay(750);
        checkCorner(one, 'bottom-left', 0);
        checkCorner(two, 'top-left', 0);
        // The outermost pixel may straddle the window edge at fractional scales.
        await checkCorners(one, true, Number(!Number.isInteger(scale)));
        console.log('PiP test passed 4K at', scale, 'with 100% second display and fixed dock');
    }
    one.move_to_monitor(1);
    await delay(700);
    assert(one.get_monitor() === 1, 'PiP did not move to second monitor');
    manager._settings.set_string('corner', 'top-left');
    await delay(600);
    checkCorner(one, 'top-left', 0);
    checkCorner(two, 'top-left', 0);
    one.move_to_monitor(0);
    await delay(700);
    assert(one.get_monitor() === 0, 'PiP did not return to first monitor');
    checkCorner(one, 'top-right', 0);
    checkCorner(two, 'top-left', 0);
    dock.set_string('dock-position', 'RIGHT');
    await until(() => area(0).x + area(0).width < geometry(0).width, 'Right dock not reserved');
    await delay(650);
    checkCorner(one, 'top-right', 0);
    checkCorner(two, 'top-left', 0);
    console.log('PiP test passed separate monitor corners, moving between displays and moving dock');
}
