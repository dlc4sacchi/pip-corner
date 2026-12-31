// Exercise the actual preferences host, including the dialog and settings bindings.
import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Preferences from './preferences.js';

function find(widget, predicate) {
    if (predicate(widget))
        return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const match = find(child, predicate);
        if (match)
            return match;
    }
    return null;
}

function delay(ms) {
    return new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));
}

export default class TestPreferences extends Preferences {
    fillPreferencesWindow(window) {
        super.fillPreferencesWindow(window);
        this.testPicker(window).catch(console.error);
    }

    async testPicker(window) {
        await delay(350);
        const settings = this.getSettings();
        for (const [option, title] of [
            ['rounded-corners', 'Round Browser PiP Corners'],
            ['lock-aspect-ratio', 'Lock Aspect Ratio'],
        ]) {
            const row = find(window, widget =>
                widget instanceof Adw.SwitchRow && widget.title === this.gettext(title));
            if (!row?.active)
                throw new Error('Missing enabled option ' + option);
            row.active = false;
            if (settings.get_boolean(option))
                throw new Error('Switch did not save ' + option);
            row.active = true;
        }
        const row = title => find(window, widget =>
            widget instanceof Adw.PreferencesRow && widget.title === this.gettext(title));
        const width = row('Starting Width (px)');
        const radius = row('Corner Radius (px)');
        const remember = row('Remember Last Size');
        if (width.sensitive || remember.active || radius.value !== 12 || width.value !== 480)
            throw new Error('Wrong browser defaults');
        window.set_visible_page(width.get_ancestor(Adw.PreferencesPage));
        await delay(300);
        row('Use Custom Width').active = true;
        row('Round Browser PiP Corners').active = false;
        remember.active = true;
        width.value = 520;
        radius.value = 30;
        if (!width.sensitive || radius.sensitive || settings.get_int('default-width') !== 520 ||
            settings.get_int('corner-radius') !== 30 || !settings.get_boolean('remember-size'))
            throw new Error('Browser controls did not update');
        const key = 'auto-pip-apps';
        const id = 'org.example.PipTest.desktop';
        const add = find(window, widget => widget instanceof Adw.ButtonRow);
        const page = add.get_ancestor(Adw.PreferencesPage);
        window.set_visible_page(page);
        await delay(300);
        const spin = find(page, widget => widget instanceof Adw.SpinRow);
        spin.value = 42;
        if (settings.get_int('auto-pip-size') !== 42)
            throw new Error('Size control did not save');
        spin.value = 35;
        add.emit('activated');
        await delay(350);
        const testRow = widget => widget instanceof Adw.ActionRow && widget.title === 'Test Player';
        const picker = window.get_visible_dialog();
        find(picker, testRow).activate();
        await delay(350);
        if (!settings.get_strv(key).includes(id))
            throw new Error('App picker did not save selection');
        find(find(page, testRow), widget => widget instanceof Gtk.Button).emit('clicked');
        if (settings.get_strv(key).includes(id) || find(page, testRow))
            throw new Error('Remove button did not clear selection');
        GLib.file_set_contents(GLib.get_home_dir() + '/prefs-ok', 'PASS');
    }
}
