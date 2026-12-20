import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { State } from "../../shared/api";
import gsap from "gsap";
const letters = "ABCDE";
const positions = [
  [-218, -105],
  [0, -104],
  [218, -105],
  [0, 49],
  ...Array.from(letters, (_, i) => [(i - 2) * 134, 237]),
];
const labels = [
  [-218, -230],
  [0, -230],
  [218, -230],
  [0, -39],
  ...Array.from(letters, (_, i) => [(i - 2) * 134, 89]),
];
function mount(
  host: HTMLDivElement,
  model: T.Group,
  choose: (n: number) => void,
) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const canvas = renderer.domElement;
  host.insertBefore(canvas, host.firstChild);
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-360, 360, 260, -260, 1, 2000);
  camera.position.set(0, 840, 543);
  camera.lookAt(0, 0, 0);
  const sun = new T.DirectionalLight(0xfff3dd, 1.95);
  sun.position.set(-320, 620, 160);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -450,
    right: 450,
    top: 450,
    bottom: -450,
    near: 5,
    far: 1350,
  });
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.7;
  sun.shadow.bias = -0.0002;
  scene.add(sun, new T.HemisphereLight(0xfffaff, 0xe3d8cf, 1.6));
  const floor = new T.Mesh(
    new T.PlaneGeometry(1600, 1600),
    new T.ShadowMaterial({ opacity: 0.21 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const palette: Record<string, number> = {
    White: 0xfaf9f2,
    Steel: 0x686970,
    Dark: 0x303239,
    Ink: 0x111215,
    Orange: 0xff591e,
  };
  const groups = positions.map(([x, z], i) => {
    const g = new T.Group();
    g.position.set(x, 0, z);
    g.userData.index = i;
    scene.add(g);
    return g;
  });
  const add = (
    g: T.Group,
    geo: T.BufferGeometry,
    col: string,
    x = 0,
    y = 0,
    z = 0,
  ) => {
    const mesh = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        color: palette[col],
        flatShading: true,
        roughness: 0.58,
        metalness: col === "Steel" ? 0.5 : 0.04,
      }),
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  for (const child of model.children) {
    const name = child.name;
    const color = Object.keys(palette).find((c) => name.endsWith(c))!;
    groups.forEach((g, i) => {
      if (
        name.startsWith(
          ["core", "pump", "tank", "rail"][i] ?? letters[i - 4],
        ) ||
        (i >= 4 && name.startsWith("drive"))
      )
        add(g, (child as T.Mesh).geometry, color);
    });
  }
  groups[3].rotation.y = Math.PI / 2;
  groups[3].scale.z = 1.32;
  groups.slice(4).forEach((g) => {
    g.scale.setScalar(1.16);
    g.position.y = 33;
  });
  groups[1].scale.setScalar(1.48);
  const box = (
    i: number,
    w: number,
    h: number,
    l: number,
    c: string,
    y: number,
    r = 4,
  ) => add(groups[i], new RoundedBoxGeometry(w, h, l, 3, r), c, 0, y);
  box(2, 131, 109, 112, "White", 56, 15);
  box(2, 132, 10, 113, "Dark", 108);
  box(2, 128, 7, 109, "Steel", 115);
  add(groups[2], new T.CylinderGeometry(17, 17, 9, 48), "Orange", 32, 122, 21);
  box(2, 74, 6, 13, "Dark", 121).position.z = -18;
  box(0, 136, 62, 3, "Dark", 47).position.z = 55;
  box(1, 35, 5, 35, "Orange", 62);
  const hose = (points: number[][], r: number, color: number) => {
    const geo = new T.TubeGeometry(
      new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p))),
      56,
      r,
      10,
      false,
    );
    const tube = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({ color, roughness: 0.34 }),
    );
    tube.castShadow = true;
    scene.add(tube);
    return tube;
  };
  hose(
    [
      [160, 38, -90],
      [106, 12, -80],
      [76, 10, -103],
      [27, 37, -105],
    ],
    4,
    0x999b9c,
  );
  hose(
    [
      [0, 32, -76],
      [0, 13, -42],
      [0, 12, 16],
    ],
    4,
    0x999b9c,
  );
  hose(
    [
      [-147, 37, -105],
      [-100, 7, -110],
      [-68, 5, -145],
      [0, 45, -130],
    ],
    2,
    0x292927,
  );
  groups.slice(4).forEach((g, i) => {
    const x = g.position.x;
    hose(
      [
        [x * 0.5, 16, 82],
        [x * 0.68, 7, 113],
        [x, 12, 145],
        [x, 43, 207],
      ],
      3.6,
      0x999b9c,
    );
    hose(
      [
        [-215 + i * 9, 46, -50],
        [-201 + i * 8, 4, -10],
        [-184 + i * 5, 4, 93],
        [x - 37, 3, 146],
        [x - 26, 19, 209],
      ],
      1.65,
      0x393839,
    );
  });
  let frame = 0;
  const render = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        renderer.render(scene, camera);
      });
  };
  const resize = new ResizeObserver(() => {
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    render();
  });
  resize.observe(host);
  const ray = new T.Raycaster();
  canvas.onclick = (e) => {
    const box = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (e.clientX - box.left)) / box.width - 1,
        1 - (2 * (e.clientY - box.top)) / box.height,
      ),
      camera,
    );
    const hit = ray.intersectObjects(groups, true)[0];
    if (hit) choose(hit.object.parent!.userData.index);
  };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  return {
    update(selected: number, on: boolean[]) {
      groups.forEach((g, i) => {
        g.children.forEach((child) => {
          const mat = (
            child as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
          ).material;
          mat.emissive.setHex(on[i] ? 0x431400 : 0);
        });
        gsap.to(g.position, {
          y: (i >= 4 ? 33 : 0) + (selected === i ? 15 : 0),
          duration: reduced ? 0 : 0.36,
          ease: "power2.out",
          overwrite: true,
          onUpdate: render,
        });
      });
      render();
    },
    dispose() {
      resize.disconnect();
      cancelAnimationFrame(frame);
      groups.forEach((g) => gsap.killTweensOf(g.position));
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });
      sun.shadow.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
export default function Rig({ s, phase }: { s: State; phase: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ReturnType<typeof mount>>(),
    [failed, fail] = useState(false),
    [selected, select] = useState(0);
  const d = s.device;
  useEffect(() => {
    let dead = false,
      rig: ReturnType<typeof mount> | undefined;
    new GLTFLoader()
      .loadAsync("/rig.glb")
      .then((asset) => {
        if (dead) return;
        rig = mount(root.current!, asset.scene, select);
        setView(rig);
      })
      .catch(() => {
        if (!dead) fail(true);
      });
    return () => {
      dead = true;
      rig?.dispose();
    };
  }, []);
  const active = [
    s.online,
    s.online && d.pump,
    false,
    false,
    ...Array.from(letters, (_, i) => !!(s.online && d.servos?.[i]?.pwm)),
  ];
  const mask = active.map(Number).join("");
  useEffect(
    () =>
      view?.update(
        selected,
        Array.from(mask, (x) => x === "1"),
      ),
    [view, selected, mask],
  );
  const rows = [
    [
      "Контроллер",
      s.lastSeen ? phase : "Нет данных",
      "ESP32 · " +
        (s.lastSeen ? "В очереди " + d.queued : "Ожидание первого хартбита"),
    ],
    [
      "Насос",
      s.lastSeen ? (d.pump ? "Включён" : "Выключен") : "Нет данных",
      d.msPerMl
        ? "Калибровка · " + d.msPerMl + " мс/мл"
        : "Расход не откалиброван",
    ],
    [
      "Бак",
      !s.lastSeen
        ? "Нет данных"
        : d.empty
          ? "Пуст"
          : d.sensor
            ? "Есть вода"
            : "Без датчика",
      d.sensor ? "Датчик уровня" : "Уровень воды отмечается вручную",
    ],
    ["Распределитель", "5 выходов", "Пассивный узел · датчика потока нет"],
    ...Array.from(letters, (l, i) => {
      const p = s.channels.find((c) => c.id === i),
        sig = d.servos?.[i];
      return [
        l + " · " + (p?.name ?? "—"),
        sig?.pwm == null
          ? "—"
          : !sig.pwm
            ? "PWM выкл"
            : sig.lastUs === p?.closedUs
              ? "Закрыть"
              : sig.lastUs === p?.openUs
                ? "Открыть"
                : "PWM вкл",
        "CH0" +
          i +
          " · " +
          (sig?.lastUs
            ? "Последний импульс " + sig.lastUs + " мкс"
            : "Нет данных об импульсе"),
      ];
    }),
  ];
  if (failed) return <p>3D недоступно. Показания приведены ниже.</p>;
  return (
    <div className="pv-rig">
      <div className="pv-map" ref={root}>
        {!view ? (
          <span>Загрузка макета…</span>
        ) : (
          rows.map(([title, value], i) => (
            <button
              key={i}
              aria-pressed={selected === i}
              data-on={active[i]}
              style={{
                left: (labels[i][0] + 360) / 7.2 + "%",
                top: (labels[i][1] + 260) / 5.2 + "%",
              }}
              onClick={() => select(i)}
            >
              <strong>
                {i >= 4 ? (
                  <>
                    {letters[i - 4]}
                    <span>{title.slice(1)}</span>
                  </>
                ) : (
                  title
                )}
              </strong>
              <small>{!s.online && i !== 3 ? "Нет связи" : value}</small>
            </button>
          ))
        )}
      </div>
      <div className="pv-reading">
        <b>{rows[selected][0]}</b>
        <span>{rows[selected][2]}</span>
      </div>
    </div>
  );
}
