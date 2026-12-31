import Clutter from 'gi://Clutter';
import { Workspace } from 'resource:///org/gnome/shell/ui/workspace.js';
import { WorkspaceThumbnail } from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { assert, delay, until, checkCorner } from './helpers.js';

export async function checkOverview(pip, settings) {
    Main.overview.show();
    await delay(600);
    const hasPreview = actor => actor instanceof Workspace
        ? actor.containsMetaWindow(pip) : actor.get_children().some(hasPreview);
    assert(hasPreview(Main.layoutManager.overviewGroup), 'Missing initial preview');
    settings.set_boolean('do-not-show-on-overview', true);
    assert(!hasPreview(Main.layoutManager.overviewGroup), 'Preview still shown');
    settings.set_boolean('do-not-show-on-overview', false);
    assert(hasPreview(Main.layoutManager.overviewGroup), 'Preview not restored');
    await delay(350);
    Main.overview.hide();
    await until(() => !Main.overview.visible, 'Overview remained open');
    console.log('PiP test passed Overview updates');

    settings.set_boolean('do-not-show-on-overview', true);
    const actor = pip.get_compositor_private();
    const group = Main.layoutManager.overviewGroup;
    const hasThumbnail = node => node instanceof WorkspaceThumbnail
        ? node._lookupIndex(pip) !== -1 : node.get_children().some(hasThumbnail);
    const copies = () => group.get_children().filter(child =>
        child instanceof Clutter.Clone && child.source === actor);
    const sampleOverview = async show => {
        const values = [];
        const id = global.stage.connect('after-paint', () => {
            const layers = [actor, ...copies()].filter(layer => layer.mapped);
            values.push(layers.reduce((sum, layer) => sum + layer.get_paint_opacity(), 0));
        });
        if (show)
            Main.overview.show();
        else
            Main.overview.hide();
        await delay(500);
        global.stage.disconnect(id);
        assert(copies().length === 0, 'Temporary PiP actor survived the transition');
        return values;
    };
    settings.set_int('offset', 0);
    await delay(350);
    for (const sticky of [true, false]) {
        settings.set_boolean('always-on-all-workspaces', sticky);
        const entering = await sampleOverview(true);
        assert(!hasPreview(group) && !hasThumbnail(group), 'PiP leaked into Overview');
        const leaving = await sampleOverview(false);
        for (const fade of [entering, leaving.reverse()]) {
            assert(new Set(fade.filter(v => v > 0 && v < 255)).size >= 4, 'Missing PiP fade');
            assert(fade.every((v, i) => v <= (fade[i - 1] ?? 255)), 'PiP flashed during Overview');
        }
        assert(actor.mapped && actor.opacity === 255, 'PiP not restored on desktop');
        checkCorner(pip, 'top-right', 0);
        console.log('PiP test passed Overview fade, sticky', sticky, entering.join(','), leaving.join(','));
    }
    settings.set_boolean('always-on-all-workspaces', true);
    Main.overview.show();
    await delay(80);
    Main.overview.hide();
    await until(() => !Main.overview.visible, 'Overview remained open');
    assert(actor.mapped && !copies().length, 'PiP leaked after quick Overview toggle');
    settings.set_boolean('do-not-show-on-overview', false);
    settings.set_int('offset', 45);
}
