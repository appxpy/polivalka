import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

// World coordinates in millimetres keep the projected light fixed during an orbit.
const daylight = T.ShaderChunk.lights_fragment_begin.replace(
  "getDirectionalLightInfo( directionalLight, directLight );",
  `getDirectionalLightInfo( directionalLight, directLight );
  #if UNROLLED_LOOP_INDEX == 0
    directLight.color *= windowLight;
  #endif`,
);

const surface = `
varying vec3 roomPos;
float speckle(vec2 v){
 vec3 p = fract(vec3(v.xyx)*.1031);
 p+=dot(p,p.yzx+33.33);
 return fract((p.x+p.y)*p.z);
}
float fleck(vec2 p){
 vec2 f=fract(p);
 f=f*f*(3.-2.*f);
 vec2 q=floor(p);
 return mix(mix(speckle(q),speckle(q+vec2(1,0)),f.x),
 mix(speckle(q+vec2(0,1)),speckle(q+1.),f.x),f.y);
}
`;
const lightMask = `
// Project the slats of a second, high window onto the workbench.
vec2 spot = vec2(roomPos.z-.39*roomPos.x-.62*roomPos.y,roomPos.x+.82*roomPos.y);
float stripes = smoothstep(.1,.33,abs(fract((spot.x+12.)/91.)-.5));
float falloff = 1.-smoothstep(290.,760.,abs(spot.y+215.));
float windowLight = .22 + (.18+.74*stripes)*falloff;
vec2 surfaceUV = roomPos.xz + roomPos.y*vec2(.38,.91);
`;
const finish: Record<string, string> = {
  pla: `
 float layer = sin(roomPos.y*31.416)*(1.-smoothstep(.025,.145,fwidth(roomPos.y)));
 float grit = (fleck(surfaceUV*3.)-.5)*(1.-smoothstep(.14,1.4,length(fwidth(surfaceUV))));
 roughnessFactor=clamp(roughnessFactor+grit*.26+layer*.06,.1,.95);
 diffuseColor.rgb *= (1.+grit*.19+layer*.044);
 float aboveTable = roomPos.y < -100. ? roomPos.y+540. : roomPos.y;
 diffuseColor.rgb *= mix(vec3(.42,.32,.26),vec3(1.),smoothstep(0.,23.,aboveTable));

 `,
  oak: `
 float pore = fleck(roomPos.xz * vec2(.14,3.6));
 roughnessFactor=clamp(.45+.14*pore+.16*diffuseColor.r,.2,.85);
 float back = smoothstep(170.,369.,-roomPos.z);
 float under = step(roomPos.y,-300.)*(1.-smoothstep(-85.,310.,roomPos.z));
 diffuseColor.rgb*=1.-back*.52-under*.4;
 diffuseColor.rgb *= (.94+.12*pore);
 `,
  leaf: `
 vec2 uvLeaf = vLeaf;
 float edge=abs(uvLeaf.x-.5)*2.;
 float rib = abs(fract(uvLeaf.y*9.-edge*1.75+edge*edge*.8)-.5);
 float vein = (1.-smoothstep(.01,.065,rib))*(1.-edge);
 float cells = fleck(surfaceUV*.22);
 diffuseColor.rgb *= vec3(.76,.87,.69)+vec3(.43,.31,.26)*(vein+cells);
 diffuseColor.rgb *= .78+.33*uvLeaf.y;
 roughnessFactor=.29+.19*cells;
 `,
  plaster: `
 float chalk=fleck(roomPos.xy*.41);
 float shelf=exp(-abs(roomPos.y+20.)*.007);
 diffuseColor.rgb*=1.-.65*shelf;
 diffuseColor.rgb *= .90+.13*chalk+.06*fleck(roomPos.xy*.017);
 `,
  ceramic: `
 float flecks=fleck(surfaceUV*1.8);
 diffuseColor.rgb*=1.-.24*smoothstep(.78,.96,flecks);
 roughnessFactor=.36+.18*flecks;
 `,
};
export function lightRoom(scene: T.Scene, renderer: T.WebGLRenderer) {
  const pmrem = new T.PMREMGenerator(renderer);
  const studio = new RoomEnvironment();
  const env = pmrem.fromScene(studio, 0.025);
  studio.dispose();
  pmrem.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = 0.32;
  scene.environmentRotation.y = -0.7;
  const done = new Set<T.Material>();
  scene.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return;
    const mat = obj.material;
    if (!(mat instanceof T.MeshStandardMaterial) || done.has(mat)) return;
    done.add(mat);
    const kind: string = mat.userData.finish ?? "";
    const original = mat.onBeforeCompile.bind(mat);
    const key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + kind;
    mat.onBeforeCompile = (shader, r) => {
      original(shader, r);
      const leaf = kind === "leaf" ? "varying vec2 vLeaf;" : "";
      shader.vertexShader =
        leaf +
        "varying vec3 roomPos;\n" +
        shader.vertexShader.replace(
          "#include <project_vertex>",
          `#include <project_vertex>
      roomPos=(modelMatrix*vec4(transformed,1.)).xyz;
      ${leaf ? "vLeaf=uv;" : ""}`,
        );
      shader.fragmentShader =
        leaf +
        surface +
        shader.fragmentShader
          .replace(
            "#include <roughnessmap_fragment>",
            "#include <roughnessmap_fragment>\n" +
              lightMask +
              (finish[kind] ?? ""),
          )
          .replace("#include <lights_fragment_begin>", daylight);
    };
  });
  return () => {
    scene.environment = null;
    env.dispose();
  };
}
