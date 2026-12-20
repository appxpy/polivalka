import { furnish } from "./Room";
import { ChevronLeft, ChevronRight, Scan, Tags, RotateCcw } from "lucide-react";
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
function mount(
  host: HTMLDivElement,
  model: T.Group,
  choose: (n: number) => void,
) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(
    Math.min(devicePixelRatio, window.innerWidth < 720 ? 1.6 : 2),
  );
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const canvas = renderer.domElement;
  host.insertBefore(canvas, host.firstChild);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(40, 1, 5, 3800);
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
  // Service cap, moulded ribs and grip on the reservoir.
  for (let n = 0; n < 30; n++) {
    const angle = (n * Math.PI) / 15;
    const rib = add(
      groups[2],
      new T.BoxGeometry(1.5, 7, 1.7),
      "Orange",
      32 + 17 * Math.sin(angle),
      122,
      21 + 17 * Math.cos(angle),
    );
    rib.rotation.y = angle;
  }
  for (let j = 0; j < 3; j++)
    box(2, 30, 1.7, 2, "Ink", 119, 0.5).position.set(-35, 119, 14 + j * 5);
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
      new T.MeshStandardMaterial({
        color: color === 0x999b9c ? 0xeadec7 : color,
        roughness: 0.24,
        transparent: color === 0x999b9c,
        opacity: 0.76,
      }),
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
  let frame = 0,
    disposed = false,
    focus = -1;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pose = { x: 0, y: 35, z: 18, angle: 0.08, tilt: 0.54, span: 780 };
  const anchor = new T.Vector3();
  function project() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const distance =
      pose.span /
      (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
    const { x, y, z, angle, tilt } = pose;
    camera.position.set(
      x + distance * Math.cos(tilt) * Math.sin(angle),
      y + distance * Math.sin(tilt),
      z + distance * Math.cos(tilt) * Math.cos(angle),
    );
    camera.lookAt(x, y, z);
    camera.updateMatrixWorld();
    host.querySelectorAll<HTMLButtonElement>(".hotspot").forEach((el, i) => {
      const [px, pz] = positions[i];
      anchor.set(px, [97, 98, 127, 35][i] ?? 77, pz).project(camera);
      el.style.left = (1 + anchor.x) * 50 + "%";
      el.style.top = (1 - anchor.y) * 50 + "%";
    });
    renderer.render(scene, camera);
  }
  function render() {
    if (!frame && !disposed)
      frame = requestAnimationFrame(() => {
        frame = 0;
        project();
      });
  }
  canvas.addEventListener("webglcontextrestored", render);
  const cleanRoom = furnish(scene, render);
  function aim(i: number, animate = true) {
    focus = i;
    const aspect = host.clientWidth / Math.max(1, host.clientHeight);
    const compact = aspect < 0.9;
    const [x, z] = positions[i] ?? [0, compact ? 70 : 46];
    const span =
      i < 0
        ? Math.max(compact ? 840 : 998, aspect * 604)
        : Math.max(i === 3 ? 440 : 284, aspect * (i === 3 ? 306 : 244));
    const tilt = i < 0 ? (compact ? 1.07 : 0.54) : i === 3 ? 0.85 : 0.62;
    gsap.to(pose, {
      x,
      z,
      span,
      tilt,
      y: i < 0 ? 40 : ([44, 46, 55, 18][i] ?? 35),
      angle: i < 0 ? 0.04 : i === 3 ? 0.1 : x > 0 ? -0.34 : 0.34,
      overwrite: true,
      duration: animate && !reduced ? 0.84 : 0,
      ease: "power3.inOut",
      onUpdate: render,
    });
    render();
  }
  const resize = new ResizeObserver(() => {
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    aim(focus, false);
  });
  resize.observe(host);
  let drag: number | undefined,
    start = 0,
    moved = false;
  canvas.onpointerdown = (e) => {
    drag = e.clientX;
    start = pose.angle;
    moved = false;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (drag === undefined) return;
    const delta = e.clientX - drag;
    if (Math.abs(delta) > 4) {
      gsap.killTweensOf(pose);
      moved = true;
    }
    if (!moved) return;
    const limit = focus < 0 ? 0.19 : 0.85;
    pose.angle = T.MathUtils.clamp(start - delta * 0.004, -limit, limit);
    render();
  };
  canvas.onlostpointercapture = () => {
    drag = undefined;
  };
  const ray = new T.Raycaster();
  canvas.onclick = (e) => {
    if (moved) return;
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
  return {
    aim,
    dispose() {
      disposed = true;
      resize.disconnect();
      cancelAnimationFrame(frame);
      gsap.killTweensOf(pose);
      canvas.removeEventListener("webglcontextrestored", render);
      cleanRoom();
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });

      renderer.dispose();
      canvas.remove();
    },
  };
}
export default function Rig({ s, phase }: { s: State; phase: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ReturnType<typeof mount>>(),
    [failed, fail] = useState(false),
    [selected, select] = useState(-1),
    [pins, togglePins] = useState(true);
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
  useEffect(() => {
    view?.aim(selected);
  }, [view, selected]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        document.querySelector("dialog[open]") ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (e.key === "Escape") select(-1);
      if (e.key === "ArrowRight") select((n) => (n + 1) % 9);
      if (e.key === "ArrowLeft") select((n) => (n <= 0 ? 8 : n - 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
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
  const caption = rows[selected];
  return (
    <div className="pv-rig">
      <div className="pv-map" ref={root}>
        {!view ? (
          <span className="load-room">
            {failed
              ? "3D недоступно. Открой показания системы."
              : "Загрузка комнаты…"}
          </span>
        ) : (
          rows.map(([title, value], i) => (
            <button
              type="button"
              className="hotspot"
              key={i}
              hidden={!pins || selected !== -1}
              data-on={active[i]}
              aria-label={title + " · " + value}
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
      {view && (
        <div className="room-dock">
          <div className="pv-reading" aria-live="polite">
            <b>{caption ? caption[0] : "Вся система"}</b>
            <span>
              {caption
                ? s.online || selected === 3
                  ? caption[1] + " · " + caption[2]
                  : "Нет связи · данные устарели"
                : "Выбери компонент или потяни сцену"}
            </span>
          </div>
          <div className="room-controls">
            <button
              title="Предыдущий компонент"
              aria-label="Предыдущий компонент"
              onClick={() => select((n) => (n <= 0 ? 8 : n - 1))}
            >
              <ChevronLeft />
            </button>
            <button
              title="Общий вид"
              aria-label="Общий вид"
              aria-pressed={selected === -1}
              onClick={() => {
                select(-1);
                view.aim(-1);
              }}
            >
              <Scan />
            </button>
            <button
              title="Следующий компонент"
              aria-label="Следующий компонент"
              onClick={() => select((n) => (n + 1) % 9)}
            >
              <ChevronRight />
            </button>
            {selected === -1 ? (
              <button
                title="Подписи"
                aria-label="Подписи"
                aria-pressed={pins}
                onClick={() => togglePins(!pins)}
              >
                <Tags size={19} />
              </button>
            ) : (
              <button
                title="Сбросить ракурс"
                aria-label="Сбросить ракурс"
                onClick={() => view.aim(selected)}
              >
                <RotateCcw size={19} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
