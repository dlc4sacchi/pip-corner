import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

const uniforms = `
    uniform vec2 pipBuffer;
    uniform vec4 pipFrame;
    uniform float pipRadius;
`;

// Use the visible frame inside the buffer, excluding client-side shadow padding.
// Multiply premultiplied RGBA together so fades retain a clean antialiased edge.
const mask = `
    vec2 p = cogl_tex_coord_in[0].xy * pipBuffer - pipFrame.xy;
    vec2 halfSize = pipFrame.zw * 0.5;
    float radius = min(pipRadius, min(halfSize.x, halfSize.y));
    vec2 d = abs(p - halfSize) - halfSize + radius;
    float dist = length(max(d, 0.0)) - radius;
    float edge = max(0.001, 0.5 * fwidth(dist));
    cogl_color_out *= 1.0 - smoothstep(-edge, edge, dist);
`;

// GNOME 51 moved the snippet API from Shell to Clutter.
const RoundedCorners = Shell.GLSLEffect
    ? GObject.registerClass(class PipLegacyCorners extends Shell.GLSLEffect {
        vfunc_build_pipeline() {
            this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, uniforms, mask, false);
        }
    })
    : GObject.registerClass(class PipRoundedCorners extends Clutter.ShaderEffect {
        vfunc_get_static_snippet() {
            return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, uniforms, mask);
        }
    });

export function syncCorners(window, state, radius) {
    // Mutter draws a shadow around X11 windows, so the mask would miss their corners.
    if (!radius || window.get_client_type() !== Meta.WindowClientType.WAYLAND) {
        state.effect?.get_actor()?.remove_effect(state.effect);
        state.effect = null;
        return;
    }
    const actor = window.get_compositor_private();
    if (!actor)
        return;
    if (!state.effect) {
        state.effect = new RoundedCorners();
        actor.add_effect_with_name('pip-corner-rounded', state.effect);
    }
    const buffer = window.get_buffer_rect();
    const frame = window.get_frame_rect();
    const set = (name, values) => {
        const uniform = Shell.GLSLEffect ? state.effect.get_uniform_location(name) : name;
        state.effect.set_uniform_float(uniform, values.length, values);
    };
    set('pipRadius', [radius]);
    set('pipBuffer', [buffer.width, buffer.height]);
    set('pipFrame', [frame.x - buffer.x, frame.y - buffer.y, frame.width, frame.height]);
}
