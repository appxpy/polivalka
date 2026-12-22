#version 300 es
/* Adapted from @daniluk/liquid-glass, FRAGMENT_SHADER
https://github.com/ptu14/liquid-glass/blob/c90ff9f098aea4b9705edf3ac83dabf3d98704d7/packages/core/src/shaders.ts
Single rounded shape, top-down UV, native backdrop blur and transparent overlay.
MIT License

Copyright (c) 2026 Mateusz Daniluk

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D backdrop;
uniform vec2 size;
uniform float dark;
uniform float dock;
uniform vec2 light;

// Lens UV to object-fit:contain image UV. The dock uses identity coordinates.
uniform vec4 imageRect;
uniform float imageAlpha;
vec4 sampleScene(vec2 point) {
  vec2 coord = (point - imageRect.xy) / imageRect.zw;
  if (dock < .5 && any(greaterThan(abs(coord - .5), vec2(.5)))) return vec4(0.);
  vec4 pixel = texture(backdrop, coord);
  pixel.a *= imageAlpha;
  return pixel;
}

float sdRoundedRect(vec2 p, vec2 half_size, float r) {
  vec2 d = abs(p) - half_size + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}


float sceneSDF(vec2 p) {
  return sdRoundedRect(p - size * .5, size * .5, size.y * .5);
}

void main() {
  vec2 u_res = size;
  vec2 pxDOM = uv * size;
  float field = sceneSDF(pxDOM);
  float u_bezelW = min(9., size.y * .17);
  const float u_refr = 2.6;
  const float u_dispStr = 0.;
  float u_specAngle = atan(light.y, light.x) - .52;
  const float u_specOpacity = .32;

  // 2. SDF normals — central differences of the same field
  float e = 1.0;
  float f_r = sceneSDF(pxDOM + vec2( e, 0.0));
  float f_l = sceneSDF(pxDOM + vec2(-e, 0.0));
  float f_u = sceneSDF(pxDOM + vec2(0.0, -e));
  float f_d = sceneSDF(pxDOM + vec2(0.0,  e));
  vec2 gradient = vec2(f_r - f_l, f_d - f_u);
  vec2 nDOM = gradient / max(length(gradient), .0001);
  vec2 nUV = nDOM;

  // 3. Edge refraction — physical model after kube.io/blog/liquid-glass-css-svg:
  // a convex-squircle bezel y = (1-(1-x)^4)^(1/4) of height = bezel width,
  // light entering vertically refracts (Snell, n = 1.5) toward the centre.
  // Flat interior → no shift; inside the bezel the image is pulled inward,
  // peaking just inside the rim and falling to 0 at the very edge.
  float edge  = 1.0 - smoothstep(0.0, u_bezelW, abs(field));
  float xb    = clamp(max(0.0, -field) / u_bezelW, 0.0, 1.0); // 0 = rim, 1 = flat
  float a     = 1.0 - xb;
  float hgt   = u_bezelW * pow(max(1.0 - a * a * a * a, 0.0), 0.25);
  float slope = a * a * a * pow(max(1.0 - a * a * a * a, 1e-4), -0.75);
  float th1   = atan(slope);                     // incidence vs surface normal
  float th2   = asin(sin(th1) / 1.5);            // refracted (air → glass)
  float dispPx = hgt * tan(th1 - th2) * (u_refr / 3.5) // refr 3.5 = physical
               + edge * u_dispStr * 100.0;             // optional broad extra
  vec2 refractedUV = uv - nUV * dispPx / u_res;  // sample toward the centre


  // The native blur provides the frosted interior. The shader adds only
  // the rolling edge. Sample RGB together to keep pale silhouettes neutral.
  vec4 scene = sampleScene(refractedUV);
  float luma = dot(scene.rgb, vec3(.2126, .7152, .0722));
  vec3 base = mix(vec3(.975), vec3(.105, .115, .13), dark);
  float coverage = scene.a * (1. - smoothstep(.80, .99, luma));
  vec3 col = mix(base, mix(vec3(luma), scene.rgb, .24), coverage * .58);

  // 6. Directional rim specular — 1:1 port from Chris Feijoo's notebook
  // (https://observablehq.com/d/ae521b86b8448743). Coefficient is
  // dotSq * (6 / distFromRim) * (1 - distFromRim/bezelW) — peaks AT the
  // rim with a 1/x curve, then linearly fades to 0 at the inner bezel edge.
  // Composited via overlay blend (top RGB and alpha both = spec gray).
  float distFromRim = max(0.5, -field);                      // px inside, avoid /0
  vec2  lightDir    = vec2(cos(u_specAngle), sin(u_specAngle));
  float dotN        = dot(nDOM, lightDir);
  float coef        = dotN * dotN * (6.0 / distFromRim)
                    * (1.0 - distFromRim / u_bezelW);
  float spec        = clamp(coef * u_specOpacity, 0.0, 1.0);

  // W3C overlay blend: lo = 2*col*t (dark bg -> multiply),
  // hi = 1 - 2*(1-col)*(1-t) (bright bg -> screen).
  // Then composite via src-over with alpha = spec.
  vec3 t        = vec3(spec);
  vec3 ovLo     = 2.0 * col * t;
  vec3 ovHi     = vec3(1.0) - 2.0 * (vec3(1.0) - col) * (vec3(1.0) - t);
  vec3 overlaid = mix(ovLo, ovHi, step(vec3(0.5), col));
  col = mix(col, overlaid, spec);

  float fw = max(fwidth(field), .001);
  float alpha = 1. - smoothstep(-fw, fw, field);
  float rim = 1. - smoothstep(.25, 1.8, abs(field));
  col = mix(col, vec3(1.), rim * spec * .70);
  color = vec4(col, alpha * (.09 + edge * .30 + rim * .45));
}
