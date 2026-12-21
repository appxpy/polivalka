#version 300 es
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

void main(){
  // Signed distance and outward gradient of a capsule in CSS pixels.
  vec2 p=(uv-.5)*size;
  float radius=size.y*.5;
  vec2 d=p-vec2(clamp(p.x,-size.x*.5+radius,size.x*.5-radius),0.);
  float depth=radius-length(d);
  if(depth<0.)discard;
  float edge=1.-smoothstep(0.,radius*.55,depth);
  vec2 n=d/max(length(d),.001);
  vec3 normal=normalize(vec3(n*edge*1.9,1.));
  vec3 eye=vec3(0.,0.,-1.);
  // Bend the sampled image at the rolled lip, with subtle colour separation.
  vec3 ray=refract(eye,normal,1./1.47);
  vec2 shift=ray.xy*(radius*1.25)/size;
  vec4 scene=sampleScene(uv+shift);
  scene.r=sampleScene(uv+shift*1.065).r;
  scene.b=sampleScene(uv+shift*.935).b;

  vec3 reflected=reflect(eye,normal);
  vec3 lamp=normalize(vec3(light-uv,.42));
  float gleam=pow(max(dot(lamp,reflected),0.),16.);
  float fresnel=.04+.96*pow(1.-normal.z,3.);
  float rim=1.-smoothstep(.25,1.9,depth);
  float shine=clamp(.17*gleam+fresnel*.9+rim*(.52+.4*dot(n,lamp.xy)),0.,1.);
  float band=sin(8.*uv.x+uv.y*2.+light.x*1.7);
  vec3 tint=mix(vec3(.97,.97,.95),vec3(.1,.115,.135),dark);
  // The opaque plant cards use a white matte. Suppress it at the lens edge.
  float coverage=scene.a*(1.-smoothstep(.77,.96,min(scene.r,min(scene.g,scene.b))));
  coverage*=mix(1.,.16+.33*edge,dock);
  vec3 lens=mix(tint,scene.rgb,coverage*(.22+.41*edge));
  vec3 gloss=mix(lens,vec3(1.,.99,.965),shine);
  gloss+=vec3(.024,.03,.035)*band-.095*edge*(1.-rim);
  color=vec4(gloss,clamp(.17+.28*edge+.5*shine+coverage*.65,0.,1.));
}
