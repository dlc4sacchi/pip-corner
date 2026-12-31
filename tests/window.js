import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const [title, application_id] = ARGV;
const app = new Gtk.Application({ application_id });
app.connect('activate', () => {
    const window = new Gtk.ApplicationWindow({
        application: app,
        title,
        default_width: 320,
        default_height: 180,
        decorated: false,
    });
    if (title === 'Picture-in-Picture') {
        const video = new Gtk.DrawingArea();
        video.set_draw_func((_widget, cr) => {
            cr.setSourceRGB(0.9, 0.1, 0.3);
            cr.paint();
        });
        window.child = video;
    }
    if (title === 'Player') {
        // Like a video player: it wants a shape, and becomes picture-in-picture in place.
        const shape = Gio.SimpleAction.new_stateful('aspect-ratio', null, new GLib.Variant('d', 16 / 9));
        window.add_action(shape);
        const switches = {
            free: () => shape.set_state(new GLib.Variant('d', 0)),
            shaped: () => shape.set_state(new GLib.Variant('d', 16 / 9)),
            sliver: () => shape.set_state(new GLib.Variant('d', 100)),
            invalid: () => shape.set_state(new GLib.Variant('d', NaN)),
            square: () => shape.set_state(new GLib.Variant('d', 1)),
            small: () => {
                window.title = 'Picture-in-Picture';
                window.set_default_size(240, 135);
            },
            normal: () => {
                window.title = title;
                window.set_default_size(320, 180);
            },
        };
        for (const [name, activate] of Object.entries(switches)) {
            const action = new Gio.SimpleAction({ name });
            action.connect('activate', activate);
            window.add_action(action);
        }
    }
    window.present();
});
app.run([]);
