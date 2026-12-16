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
    window.present();
});
app.run([]);
