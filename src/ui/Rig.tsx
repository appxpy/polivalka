import { useContext } from "react";
import { LinkContext, linkLabel } from "../link";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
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
  [-720, 55],
  [-565, -195],
  [-725, 245],
  [-100, 221],
  ...Array.from(letters, (_, i) => [210 - 155 * i, 0]),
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
    camera = new T.PerspectiveCamera(40, 1, 3, 11000);
  const palette: Record<string, number> = {
    White: 0xfaf9f2,
    Blue: 0x235699,
    Ivory: 0xf4e7cd,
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
        flatShading: !geo.getAttribute("normal"),
        roughness: col === "Blue" ? 0.27 : 0.52,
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
        add(
          g,
          name === "pumpBlue" || name === "pumpIvory"
            ? toCreasedNormals((child as T.Mesh).geometry, Math.PI / 4)
            : (child as T.Mesh).geometry,
          color,
        );
    });
  }

  groups[3].scale.z = 1.32;
  groups.slice(4).forEach((g) => {
    g.scale.setScalar(1.16);
    g.position.y = 33;
  });
  groups[1].scale.setScalar(1.28);
  groups[2].position.y = -540;
  groups[2].scale.set(1.4, 1.74, 1.42);
  groups[3].rotation.y = -Math.PI / 2;
  for (const g of groups.slice(4)) g.rotation.y = -Math.PI / 2;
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
      color === 0x999b9c ? 360 : 132,
      r,
      16,
      false,
    );
    const tube = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        color: color === 0x999b9c ? 0xc4dee4 : color,
        roughness: 0.19,
        transparent: color === 0x999b9c,
        depthWrite: color !== 0x999b9c,
        side: color === 0x999b9c ? T.DoubleSide : T.FrontSide,
        opacity: color === 0x999b9c ? 0.58 : 1,
      }),
    );
    if (color === 0x999b9c) {
      tube.material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `
          float rim = pow(1.0 - abs(dot(normal,normalize(vViewPosition))),2.0);
          outgoingLight += vec3(0.19,0.21,0.22)*rim;
          diffuseColor.a=0.34+0.61*rim;
          #include <opaque_fragment>`,
        );
      };
    }
    tube.castShadow = true;
    scene.add(tube);
    return tube;
  };
  for (const side of [-1, 1]) {
    const collar = add(
      groups[1],
      new T.CylinderGeometry(4.1, 4.25, 4, 40),
      "Steel",
      -33,
      52,
      16.5 * side,
    );
    collar.material.roughness = 0.33;
  }
  const silicone = 0x999b9c;
  // Ports in pump-local coordinates are (-33, 55, +/-16.5) mm before scaling.
  hose(
    [
      [-607.24, 66, -216.12],
      [-607.24, 80, -216.12],
      [-610, 99, -217],
      [-629, 106, -222],
      [-710, 16, -244],
      [-855, 8, -213],
      [-893, 0, -176],
      [-904, -81, -92],
      [-877, -264, 108],
      [-782, -270, 243],
      [-765, -335, 255],
    ],
    3.35,
    silicone,
  );
  hose(
    [
      [-607.24, 66, -173.88],
      [-607.24, 80, -173.88],
      [-610, 96, -161],
      [-628, 94, -139],
      [-634, 43, -98],
      [-576, 27, -45],
      [-561, 4, 117],
      [-482, 4, 211],
      [-333, 6, 221],
      [-245, 17, 221],
    ],
    3.35,
    silicone,
  );
  for (let k = 0; k < 2; k++)
    hose(
      [
        [-707 + k * 5, 43, 0],
        [-706 + k * 5, 28, -36],
        [-687, 4 + k * 2, -146],
        [-637, 4 + k * 2, -264],
        [-509, 4 + k * 2, -264],
        [-489, 12 + k * 2, -222],
        [-506, 28 + k * 3, -195],
      ],
      1.5,
      k ? 0x972619 : 0x242022,
    );
  groups.slice(4).forEach((g, i) => {
    const x = g.position.x;
    hose(
      [
        [-100 + (2 - i) * 54, 15, 185],
        [-100 + (2 - i) * 58, 12, 154],
        [x - (2 - i) * 23, 5, 98],
        [x, 12, 77],
        [x, 44, 49],
      ],
      3.35,
      silicone,
    );
    // Separate signal, power and ground along the back edge.
    const lane = -120 + i * 7;
    for (let k = 0; k < 3; k++) {
      const h = 3 + k * 2.1;
      hose(
        [
          [-643, 42 + k * 2, 38 + i * 4],
          [-610, 31 + k * 2, 32 + i * 5],
          [-614, h, -57 + i * 4],
          [-571, h, lane],
          [-494, h, lane],
          [x - 40, h, lane],
          [x - 12, h, lane + 14],
          [x, h + 9, -71],
          [x, 23 + k * 2, -49],
        ],
        1.03,
        [0x3d271e, 0xad2713, 0xe96e1e][k],
      );
    }
    const pot = 400 + i * 186;
    hose(
      [
        [x, 45, -49],
        [x + 4, 21, -79],
        [x + 34, 12, -168 + i * 9],
        [x + 120, 4, -242 + i * 12],
        [pot - 100, 4, -242 + i * 12],
        [pot - 39, 21, -190],
        [pot - 28, 110, -123],
        [pot - 31, 120, -80],
        [pot - 24, 87, -59],
      ],
      2.9,
      silicone,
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
    // Keep the lens ahead of the shelf edge when passing between levels.
    const lensY = y + distance * Math.sin(tilt);
    const clearance = 1 - T.MathUtils.smoothstep(Math.abs(lensY), 45, 195);
    camera.position.set(
      x + distance * Math.cos(tilt) * Math.sin(angle),
      lensY,
      Math.max(
        z + distance * Math.cos(tilt) * Math.cos(angle),
        -350 + clearance * 860,
      ),
    );
    camera.lookAt(x, y, z);
    camera.updateMatrixWorld();
    host.querySelectorAll<HTMLButtonElement>(".hotspot").forEach((el, i) => {
      const [px, pz] = positions[i];
      anchor.set(px, [97, 72, -326, 35][i] ?? 77, pz).project(camera);
      const pos = ((1 + anchor.x) * w) / 2;
      const margin = el.offsetWidth / 2 + 5;
      el.style.left = Math.max(margin, Math.min(w - margin, pos)) + "px";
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
    const [x, z] = positions[i] ?? [compact ? -250 : 40, 62];
    const span =
      i < 0
        ? Math.max(compact ? 1330 : 1970, aspect * 990)
        : Math.max(
            i === 2 ? 425 : i === 3 ? 440 : 260,
            aspect * (i === 2 ? 405 : i === 3 ? 306 : 224),
          );
    const tilt =
      i < 0 ? (compact ? 0.63 : 0.425) : i === 2 ? 0.18 : i === 3 ? 0.88 : 0.68;
    gsap.to(pose, {
      x,
      z,
      span,
      tilt,
      y: i < 0 ? -130 : ([44, 36, -435, 18][i] ?? 35),
      angle:
        i < 0 ? 0.095 : i === 1 ? -0.38 : i === 3 ? 0.1 : x > 0 ? -0.34 : 0.34,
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
      .loadAsync("/rig.glb?v=film2")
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
  const link = useContext(LinkContext);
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
              <small>
                {link !== "live" && i !== 3 ? linkLabel[link] : value}
              </small>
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
                ? link === "live" || selected === 3
                  ? caption[1] + " · " + caption[2]
                  : linkLabel[link] + " · данные устарели"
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
