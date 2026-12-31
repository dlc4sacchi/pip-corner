import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Workspace } from 'resource:///org/gnome/shell/ui/workspace.js';
import { WorkspaceThumbnail } from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import { prefersReducedMotion } from './motion.js';

// Keep Shell's private workspace and thumbnail APIs confined to this module.
// A hidden window only needs a clone during the Overview transition.
export class Overview {
    constructor(signals) {
        this._hidden = new Map();
        this._injections = new InjectionManager();
        // A Shell update must not break window management if the preview API changes.
        this._supported = [Workspace, WorkspaceThumbnail].every(type =>
            typeof type.prototype._isOverviewWindow === 'function');
        if (!this._supported) {
            console.warn('PiP Corner cannot filter previews on this version of GNOME Shell');
            return;
        }
        const hidden = window => this._hidden.has(window);
        this._injections.overrideMethod(Workspace.prototype, '_isOverviewWindow',
            original => function (window) {
                return !hidden(window) && original.call(this, window);
            });
        this._injections.overrideMethod(WorkspaceThumbnail.prototype, '_isOverviewWindow',
            original => function (actor) {
                return !hidden(actor.get_meta_window()) && original.call(this, actor);
            });

        // Shell hides the entire desktop at the start of Overview. Filtered
        // windows have no workspace preview to animate in its place.
        this._adjustment = Main.overview._overview?.controls?._stateAdjustment;
        if (this._adjustment) {
            const sync = () => this._syncOverviewFade();
            this._adjustment.connectObject('notify::value', sync, signals);
            Main.overview.connectObject('showing', sync, 'hidden', sync, signals);
        }
    }

    setHidden(window, hide, refresh = true) {
        if (!this._supported || hide === this._hidden.has(window))
            return;

        if (hide) {
            this._hidden.set(window, null);
        } else {
            this._hidden.get(window)?.destroy();
            this._hidden.delete(window);
        }
        if (refresh)
            this._refreshOverview(window, hide);
    }

    destroy() {
        this._injections.clear();
        for (const window of this._hidden.keys())
            this.setHidden(window, false);
    }

    _syncOverviewFade() {
        if (!this._hidden.size)
            return;

        // Follow the same progress for keyboard activation, swipes and reversals.
        // At the desktop and in the settled Overview there is no extra actor.
        const progress = this._adjustment.value;
        const scale = prefersReducedMotion() ? 1 : 1 - 0.12 * progress;
        const workspace = global.workspace_manager.get_active_workspace();
        for (let [window, clone] of this._hidden) {
            if (!Main.overview.visible || progress >= 1 ||
                !window.showing_on_its_workspace() ||
                !window.located_on_workspace(workspace)) {
                if (clone) {
                    clone.destroy();
                    this._hidden.set(window, null);
                }
                continue;
            }

            if (!clone) {
                const source = window.get_compositor_private();
                if (!source?.visible)
                    continue;
                clone = new Clutter.Clone({ source, reactive: false });
                // A corner slide can still be in progress when Overview opens.
                for (const axis of ['x', 'y'])
                    source.bind_property(axis, clone, axis, GObject.BindingFlags.SYNC_CREATE);
                clone.set_pivot_point(0.5, 0.5);
                Main.layoutManager.overviewGroup.add_child(clone);
                this._hidden.set(window, clone);
            }
            clone.opacity = Math.round(255 * (1 - progress));
            clone.set_scale(scale, scale);
        }
    }

    _refreshOverview(window, hide) {
        // Update only existing previews. Synthetic workspace events also affect
        // unrelated extensions and cause visible remove/add flicker.
        if (!Main.overview.visible || Main.overview.closing)
            return;
        const visit = actor => {
            if (actor instanceof Workspace || actor instanceof WorkspaceThumbnail) {
                if (hide)
                    actor._doRemoveWindow?.(window);
                else
                    actor._doAddWindow?.(window);
                return;
            }
            for (const child of actor.get_children())
                visit(child);
        };
        visit(Main.layoutManager.overviewGroup);
    }
}
