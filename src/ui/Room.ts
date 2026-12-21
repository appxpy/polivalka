import { lightRoom } from "./Finish";
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// All dimensions in mm. Batch repeated props so the room stays inexpensive to orbit.
export function furnish(
  scene: T.Scene,
  invalidate: () => void,
  renderer: T.WebGLRenderer,
) {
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
    new RoundedBoxGeometry(2180, 30, 628, 3, 4),
    new T.MeshStandardMaterial({
      map: oak,
      color: 0xfff8ee,
      normalMap: grain,
      normalScale: new T.Vector2(0.16, 0.16),
      roughness: 0.54,
    }),
  );
  table.material.userData.finish = "oak";
  table.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      `#include <map_fragment>
 diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.135,.054,.023), .2);`,
    );
  };
  table.position.set(220, -15, -28);
  const desk = new T.Mesh(
    new RoundedBoxGeometry(2300, 44, 1030, 3, 6),
    table.material,
  );
  desk.position.set(120, -562, 110);
  desk.receiveShadow = true;
  scene.add(desk);
  table.castShadow = table.receiveShadow = true;
  scene.add(table);
  const wall = new T.Group();
  scene.add(wall);
  const wallBatches = new Map<number, T.BufferGeometry[]>();
  const props = new Map<number, T.BufferGeometry[]>();
  let batches = wallBatches;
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
  box(0, 300, -450, 7600, 5900, 40, plaster);

  // Deep window reveal and venetian blinds.
  const light = document.createElement("canvas");
  light.width = 512;
  light.height = 512;
  const skyLight = light.getContext("2d")!;
  const grad = skyLight.createLinearGradient(0, 0, 60, 512);
  grad.addColorStop(0, "#cadcea");
  grad.addColorStop(0.6, "#fff5dd");
  grad.addColorStop(1, "#ffc176");
  skyLight.fillStyle = grad;
  skyLight.fillRect(0, 0, 512, 512);
  skyLight.filter = "blur(11px)";
  for (let i = 0; i < 125; i++) {
    const x = rnd() * 512;
    skyLight.fillStyle = i % 3 ? "#48604452" : "#ffefaa6e";
    skyLight.beginPath();
    skyLight.arc(
      x,
      530 - 180 * rnd() - Math.abs(x - 275) * 0.58,
      9 + rnd() * 40,
      0,
      Math.PI * 2,
    );
    skyLight.fill();
  }
  const windowMap = new T.CanvasTexture(light);
  windowMap.colorSpace = T.SRGBColorSpace;
  const glass = new T.Mesh(
    new T.PlaneGeometry(900, 750),
    new T.MeshBasicMaterial({ map: windowMap, toneMapped: false }),
  );
  glass.position.set(-420, 464, -422);
  wall.add(glass);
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
  for (const x of [-801, -479, -361, -40])
    box(x, 465, -356, 1.4, 735, 1.4, 0x94816d);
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
    for (let i = 0; i < 27; i++) {
      const az = i * 2.4 + rnd() * 0.52,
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
      const leaf = new T.PlaneGeometry(1, 1, 10, 20),
        v = leaf.attributes.position;
      const curl = rnd() * 1.1 - 0.55,
        length = 75 + rnd() * 52,
        breadth = 21 + rnd() * 19;
      for (let j = 0; j < v.count; j++) {
        const t = v.getY(j) + 0.5,
          u = v.getX(j) * 2;
        const width = Math.sin(Math.PI * t) ** 0.74;
        v.setXYZ(
          j,
          u * width * breadth * size,
          (Math.sin(t * 2.7) * 34 -
            t * t * 64 +
            Math.abs(u) * width * 8 +
            u * width * curl * 33 +
            Math.sin(t * 38 + Math.abs(u) * 4) * width * 1.3) *
            size,
          t * length * size,
        );
      }
      leaf.computeVertexNormals();
      const midrib = new T.CatmullRomCurve3(
        Array.from({ length: 10 }, (_, k) => {
          const t = k / 10;
          return new T.Vector3(
            0,
            (Math.sin(t * 2.7) * 34 - t * t * 64 + 1) * size,
            t * length * size,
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
  plant(81, 224, -367, 0.45, 0xaba795);
  batches = props;
  for (let i = 0; i < 5; i++)
    plant(
      400 + 186 * i,
      0,
      -55,
      0.76,
      [0xe4d7c1, 0x383123, 0xb05c34, 0xe0d1b7, 0xd3b588][i],
    );
  for (const x of [-800, -420, 530, 1130]) {
    box(x, -110, -390, 28, 200, 78, trim);
    box(x, -40, -180, 28, 20, 440, trim);
    put(new T.BoxGeometry(21, 22, 285), trim, x, -118, -254, -0.61);
  }
  for (const x of [-840, 1080]) {
    box(x, -912, 145, 68, 660, 62, trim, 6);
    box(x, -1232, 145, 74, 32, 707, trim, 7);
  }
  box(120, -1260, 130, 7200, 16, 5800, timber);
  box(120, -607, 105, 2000, 46, 78, trim);
  // Workstation below the watering shelf.
  box(24, -286, -121, 626, 365, 34, 0x201e1d, 12);
  box(24, -286, -102, 609, 346, 5, 0x182426, 3);
  const display = document.createElement("canvas");
  display.width = 1024;
  display.height = 576;
  const screen = display.getContext("2d")!;
  const sky = screen.createLinearGradient(0, 0, 0, 576);
  sky.addColorStop(0, "#172538");
  sky.addColorStop(0.62, "#da8150");
  sky.addColorStop(1, "#f6ac61");
  screen.fillStyle = sky;
  screen.fillRect(0, 0, 1024, 576);
  screen.fillStyle = "#ffdfa0";
  screen.beginPath();
  screen.arc(704, 260, 75, 0, 2 * Math.PI);
  screen.fill();
  for (let i = 0; i < 6; i++) {
    screen.fillStyle = [
      "#995542",
      "#83473e",
      "#633c3a",
      "#402f33",
      "#23212b",
      "#171922",
    ][i];
    screen.beginPath();
    screen.moveTo(0, 576);
    for (let x = 0; x <= 1024; x += 2) {
      screen.lineTo(
        x,
        287 +
          45 * i +
          Math.sin(x * 0.008 + i * 3) * 32 +
          Math.sin(x * 0.021 + i) * 11 +
          rnd() * 3,
      );
    }
    screen.lineTo(1024, 576);
    screen.fill();
  }
  const wallpaper = new T.CanvasTexture(display);
  wallpaper.colorSpace = T.SRGBColorSpace;
  const monitor = new T.Mesh(
    new T.PlaneGeometry(604, 340),
    new T.MeshBasicMaterial({
      map: wallpaper,
      color: 0xaaa7ac,
      toneMapped: false,
    }),
  );
  monitor.position.set(24, -286, -98);
  scene.add(monitor);
  box(24, -448, -154, 77, 180, 27, trim);
  box(24, -533, -112, 215, 14, 134, trim, 7);
  box(10, -537, 328, 825, 6, 325, 0x354339, 3);
  box(-30, -524, 335, 408, 20, 139, 0x232321, 7);
  for (let j = 0; j < 5; j++)
    for (let k = 0; k < 16; k++) {
      if (j === 4 && k > 4 && k < 11) continue;
      const space = j === 4 && k === 4;
      box(
        -217 + 25 * k + (space ? 75 : 0),
        -510,
        286 + 24 * j,
        space ? 172 : 22,
        12,
        21,
        k === 15 && j === 0
          ? 0xff591e
          : j === 0 || k === 0
            ? 0x88837a
            : 0xded6c7,
        3,
      );
    }
  box(303, -519, 333, 76, 40, 117, 0xe4dfd4, 19);
  box(303, -499, 310, 2, 1, 32, 0x635957);
  box(303, -498, 312, 7, 6, 16, 0x4a4643, 2);
  box(303, -503, 332, 60, 1, 1, 0x44413a);
  for (let i = 0; i < 3; i++)
    box(
      -528,
      -530 + 13 * i,
      322,
      170,
      13,
      241,
      [0xb7581d, 0xe7dfcc, 0x393c38][i],
      3,
    );
  put(new T.CylinderGeometry(43, 39, 92, 64), 0xf4efe2, 588, -494, 228);
  put(new T.CylinderGeometry(39, 39, 2, 64), 0x391c0e, 588, -447, 228);
  put(new T.TorusGeometry(26, 5, 12, 42), 0xf4efe2, 632, -494, 228);
  put(new T.CylinderGeometry(72, 76, 14, 48), trim, 758, -533, -86);
  box(758, -365, -86, 14, 340, 14, trim);
  box(655, -200, -86, 220, 12, 14, trim);
  put(new T.CylinderGeometry(24, 70, 73, 48), trim, 550, -228, -86);
  // Warm light reflected from the underside of the shelf.
  const strip = new T.Mesh(
    new T.BoxGeometry(1900, 3, 5),
    new T.MeshBasicMaterial({ color: 0xffdda6 }),
  );
  strip.position.set(170, -31, -284);
  scene.add(strip);
  const bounce = new T.PointLight(0xffad61, 34000, 500);
  bounce.position.set(-450, -90, -304);
  scene.add(bounce);
  const lamp = new T.PointLight(0xffae52, 260000, 795);
  lamp.position.set(550, -272, -86);
  scene.add(lamp);
  const bulb = new T.Mesh(
    new T.CircleGeometry(64, 48),
    new T.MeshBasicMaterial({ color: 0xffefb3 }),
  );
  bulb.rotation.x = Math.PI / 2;
  bulb.position.set(550, -265, -86);
  scene.add(bulb);
  // A continuous plaster backdrop beyond the opening cut away for the camera.
  for (const side of [-1, 1]) {
    box(0, 800, side * 5850, 12000, 4200, 45, 0x62564c);
    box(side * 5900, 800, 0, 45, 4200, 12000, 0x62564c);
  }
  const leafColors = [0x29451d, 0x436228, 0x536932, 0x24452a];
  for (const batch of [props, wallBatches])
    for (const [color, list] of batch) {
      const geo = mergeGeometries(list);
      const obj = new T.Mesh(
        geo,
        new T.MeshStandardMaterial({
          color,
          side: T.DoubleSide,
          roughness: 0.83,
        }),
      );
      obj.material.userData.finish = leafColors.includes(color)
        ? "leaf"
        : color === plaster
          ? "plaster"
          : [
                0xe4d7c1, 0x383123, 0xb05c34, 0xe0d1b7, 0xd3b588, 0xf4efe2,
              ].includes(color)
            ? "ceramic"
            : "";
      obj.castShadow = color !== 0x62564c;
      obj.receiveShadow = true;
      (batch === wallBatches ? wall : scene).add(obj);
    }
  // Contact shadows approximate occlusion under the casings, independent of the key light.
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.filter = "blur(9px)";
  ctx.fillRect(16, 16, 96, 96);
  const shadow = new T.CanvasTexture(c);
  function shade(x: number, z: number, w: number, d: number, y = 0) {
    const m = new T.Mesh(
      new T.PlaneGeometry(w * 1.5, d * 1.5),
      new T.MeshBasicMaterial({
        map: shadow,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      }),
    );
    m.position.set(x, y + 0.3, z);
    m.rotation.x = -Math.PI / 2;
    scene.add(m);
  }
  shade(-720, 55, 162, 123);
  shade(-725, 245, 186, 164, -540);
  shade(-565, -195, 121, 61);
  shade(-100, 221, 296, 75);
  for (let i = 0; i < 5; i++) {
    shade(210 - 155 * i, 0, 80, 108);
    shade(400 + 186 * i, -55, 86, 86);
  }
  shade(24, -112, 202, 125, -540);
  shade(758, -86, 133, 130, -540);
  shade(-528, 322, 155, 221, -540);
  shade(303, 333, 74, 100, -534);
  shade(10, 328, 800, 312, -540);
  shade(-30, 335, 420, 140, -533);
  shade(588, 228, 93, 93, -540);
  const sun = new T.DirectionalLight(0xffdeb1, 5.3);
  sun.position.set(-1200, 1450, 435);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -1330,
    right: 1330,
    top: 1120,
    bottom: -1120,
    near: 30,
    far: 3700,
  });
  const resolution = window.innerWidth < 720 ? 1024 : 2048;
  sun.shadow.mapSize.set(resolution, resolution);
  sun.shadow.normalBias = 0.48;
  sun.shadow.bias = -0.0001;
  sun.shadow.radius = 5;
  const fill = new T.DirectionalLight(0xe2ebff, 0.47);
  fill.position.set(1, 2, 3);
  const glow = new T.PointLight(0xffa145, 123000, 850);
  glow.position.set(290, 170, -265);
  scene.add(sun, fill, glow, new T.HemisphereLight(0xffeedc, 0xcf9976, 0.42));
  scene.fog = new T.FogExp2(0x947458, 0.000096);
  scene.background = new T.Color(0x897161);
  const clear = lightRoom(scene, renderer);
  return {
    wall,
    dispose() {
      clear();
      windowMap.dispose();
      wallpaper.dispose();
      shadow.dispose();
      oak.dispose();
      grain.dispose();
      sun.shadow.dispose();
    },
  };
}
