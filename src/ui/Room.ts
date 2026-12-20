import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// All dimensions in mm. Batch repeated props so the room stays inexpensive to orbit.
export function furnish(scene: T.Scene, invalidate: () => void) {
  let seed = 417;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const loader = new T.TextureLoader();
  const oak = loader.load("/wood_table_001Diffuse.webp", invalidate);
  oak.colorSpace = T.SRGBColorSpace;
  const grain = loader.load("/wood_table_001nor_gl.webp", invalidate);
  for (const map of [oak, grain]) {
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.repeat.set(1.2, 1.6);
    map.anisotropy = 4;
    map.rotation = Math.PI / 2;
  }
  const table = new T.Mesh(
    new T.PlaneGeometry(2400, 1800),
    new T.MeshStandardMaterial({
      map: oak,
      color: 0xfff8ee,
      normalMap: grain,
      normalScale: new T.Vector2(0.28, 0.28),
      roughness: 0.54,
    }),
  );
  table.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      `#include <map_fragment>
 diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.245,.132,.071), .35);`,
    );
  };
  table.rotation.x = -Math.PI / 2;
  table.position.z = 475;
  table.receiveShadow = true;
  scene.add(table);
  const batches = new Map<number, T.BufferGeometry[]>();
  function put(
    geo: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const list = batches.get(color) ?? [];
    geo.rotateX(rx).rotateZ(rz).rotateY(ry).translate(x, y, z);
    list.push(geo.index ? geo.toNonIndexed() : geo);
    batches.set(color, list);
  }
  const box = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: number,
    r = 0,
  ) =>
    put(
      r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d),
      c,
      x,
      y,
      z,
    );
  const plaster = 0xbda589,
    timber = 0x70442d,
    trim = 0x352b24;
  box(0, 300, -450, 3200, 2100, 40, plaster);
  box(0, -21, 165, 2100, 40, 1210, timber);
  box(0, 8, -422, 2100, 16, 14, timber);
  // Deep window reveal and venetian blinds.
  const glass = new T.Mesh(
    new T.PlaneGeometry(900, 750),
    new T.MeshBasicMaterial({ color: 0xffedbe, toneMapped: false }),
  );
  glass.position.set(-420, 464, -422);
  scene.add(glass);
  for (const x of [-870, -420, 30]) box(x, 464, -404, 21, 760, 40, trim);
  for (let j = 0; j < 18; j++)
    put(
      new T.BoxGeometry(906, 4, 36),
      0xe3cfaf,
      -420,
      115 + j * 42,
      -376,
      -0.38,
    );
  box(-420, 86, -375, 956, 19, 114, timber, 3);
  for (let i = 0; i < 22; i++)
    box(460 + i * 30, 380, -419, 18, 850, 17, timber, 2);
  // Wall shelf, framed botanical print and books.
  box(290, 216, -367, 490, 15, 115, timber, 3);
  box(220, 360, -403, 206, 246, 11, trim);
  box(220, 360, -396, 194, 234, 6, 0xffefd2);
  put(new T.CircleGeometry(58, 64), 0xb75523, 220, 381, -391);
  for (let n = 0; n < 7; n++)
    box(220, 302 + n * 6, -390, 120 - n * 8, 2, 2, trim);
  for (let n = 0; n < 8; n++) {
    const h = 85 + 55 * rnd();
    box(
      360 + 19 * n,
      224 + h / 2,
      -365,
      18,
      h,
      78,
      [trim, 0xaa4821, 0xd5b783, 0x434634][n % 4],
      1.5,
    );
    box(360 + 19 * n, 240, -325, 11, 2, 2, 0xe2c794);
  }
  function plant(x: number, y: number, z: number, size: number, col: number) {
    const cylinder = (
      a: number,
      b: number,
      h: number,
      level: number,
      c: number,
    ) =>
      put(
        new T.CylinderGeometry(a * size, b * size, h * size, 48),
        c,
        x,
        y + level * size,
        z,
      );
    cylinder(66, 49, 111, 55.5, col);
    cylinder(68, 68, 10, 106, col);
    cylinder(64, 64, 4, 111, 0x35251b);
    for (let j = 0; j < 350; j++) {
      const a = rnd() * 6.283,
        r = Math.sqrt(rnd()) * 60 * size;
      put(
        new T.IcosahedronGeometry((rnd() * 3 + 1) * size),
        [0x4c3424, 0x241a0e, 0x543122, 0x362117, 0x201608, 0x765d42][j % 6],
        x + Math.sin(a) * r,
        y + (113 + rnd()) * size,
        z + Math.cos(a) * r,
      );
    }
    for (let j = 0; j < 9; j++) {
      put(
        new T.TorusGeometry((51.2 + j * 1.7) * size, 0.56 * size, 5, 64),
        col,
        x,
        y + (13 + j * 11) * size,
        z,
        Math.PI / 2,
      );
    }
    for (let i = 0; i < 34; i++) {
      const az = i * 2.4,
        rad = (35 + 80 * rnd()) * size,
        h = (160 + 180 * rnd()) * size;
      const start = new T.Vector3(x, y + 100 * size, z);
      const end = new T.Vector3(
        x + rad * Math.sin(az),
        y + h,
        z + rad * Math.cos(az),
      );
      const path = new T.QuadraticBezierCurve3(
        start,
        new T.Vector3(x, y + h * 0.87, z),
        end,
      );
      put(new T.TubeGeometry(path, 9, 1.3 * size, 6, false), 0x46522a, 0, 0, 0);
      const leaf = new T.PlaneGeometry(1, 1, 6, 12),
        v = leaf.attributes.position;
      for (let j = 0; j < v.count; j++) {
        const t = v.getY(j) + 0.5,
          u = v.getX(j) * 2;
        const width = Math.sin(Math.PI * t) ** 0.74;
        v.setXYZ(
          j,
          u * width * 36 * size,
          (Math.sin(t * 2.7) * 34 -
            t * t * 64 +
            Math.abs(u) * width * 11 +
            Math.sin(t * 38 + Math.abs(u) * 4) * width * 1.3) *
            size,
          t * 105 * size,
        );
      }
      leaf.computeVertexNormals();
      const midrib = new T.CatmullRomCurve3(
        Array.from({ length: 10 }, (_, k) => {
          const t = k / 10;
          return new T.Vector3(
            0,
            (Math.sin(t * 2.7) * 34 - t * t * 64 + 1) * size,
            t * 105 * size,
          );
        }),
      );
      put(
        new T.TubeGeometry(midrib, 16, 0.66 * size, 4, false),
        0x829143,
        end.x,
        end.y,
        end.z,
        0,
        az,
      );
      put(
        leaf,
        [0x29451d, 0x436228, 0x536932, 0x24452a][i % 4],
        end.x,
        end.y,
        end.z,
        0,
        az,
      );
    }
  }
  plant(-405, 0, -220, 1.15, 0xa34c2c);
  plant(475, 0, -95, 1.2, 0xdfc9a6);
  plant(81, 224, -367, 0.45, 0xaba795);
  plant(-576, 0, 125, 1.52, 0xe1cead);
  for (const [color, list] of batches) {
    const geo = mergeGeometries(list);
    const obj = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        color,
        side: T.DoubleSide,
        roughness: 0.83,
      }),
    );
    obj.castShadow = obj.receiveShadow = true;
    scene.add(obj);
  }
  // Contact shadows approximate occlusion under the casings, independent of the key light.
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.filter = "blur(9px)";
  ctx.fillRect(16, 16, 96, 96);
  const shadow = new T.CanvasTexture(c);
  function shade(x: number, z: number, w: number, d: number) {
    const m = new T.Mesh(
      new T.PlaneGeometry(w * 1.5, d * 1.5),
      new T.MeshBasicMaterial({
        map: shadow,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      }),
    );
    m.position.set(x, 0.3, z);
    m.rotation.x = -Math.PI / 2;
    scene.add(m);
  }
  shade(-218, -105, 162, 123);
  shade(218, -105, 130, 116);
  shade(0, -104, 72, 72);
  shade(0, 49, 296, 75);
  for (let i = -2; i <= 2; i++) shade(i * 134, 237, 108, 80);
  shade(-405, -220, 146, 146);
  shade(475, -95, 144, 144);
  const sun = new T.DirectionalLight(0xffdfab, 3.15);
  sun.position.set(-330, 710, -205);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -660,
    right: 660,
    top: 670,
    bottom: -670,
    near: 30,
    far: 1850,
  });
  const resolution = window.innerWidth < 720 ? 1024 : 2048;
  sun.shadow.mapSize.set(resolution, resolution);
  sun.shadow.normalBias = 0.48;
  sun.shadow.bias = -0.0001;
  sun.shadow.radius = 5;
  const fill = new T.DirectionalLight(0xffebcf, 1.05);
  fill.position.set(1, 2, 3);
  const glow = new T.PointLight(0xffad53, 75000, 850);
  glow.position.set(290, 170, -265);
  scene.add(sun, fill, glow, new T.HemisphereLight(0xfff3e2, 0xd9b69b, 1.68));
  scene.background = new T.Color(0xb59a79);
  return () => {
    shadow.dispose();
    oak.dispose();
    grain.dispose();
    sun.shadow.dispose();
  };
}
