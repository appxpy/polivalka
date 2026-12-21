import fragment from "./glass.frag?raw";

const vertex = `#version 300 es
out vec2 uv;
void main(){
  vec2 corner=vec2((gl_VertexID<<1)&2, gl_VertexID&2);
  uv=vec2(corner.x,1.-corner.y);
  gl_Position=vec4(corner*2.-1.,0.,1.);
}`;

// Share one small WebGL drawing buffer across all lenses. Each instance keeps
// its last frame as a bitmap so the GPU can sleep between interactions.
function createRenderer() {
  const surface = document.createElement("canvas");
  const gl = surface.getContext("webgl2", {
    depth: false,
    antialias: false,
    premultipliedAlpha: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("Glass unavailable", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  const size = gl.getUniformLocation(program, "size");
  const dock = gl.getUniformLocation(program, "dock");
  const dark = gl.getUniformLocation(program, "dark");
  const light = gl.getUniformLocation(program, "light");
  const texture = document.createElement("canvas").getContext("2d")!;
  surface.addEventListener("webglcontextlost", () => {
    renderer = null;
  });
  return (target: CanvasRenderingContext2D, x: number, y: number) => {
    const canvas = target.canvas;
    const box = canvas.getBoundingClientRect();
    if (
      box.width < 2 ||
      box.height < 2 ||
      box.bottom < 0 ||
      box.top > innerHeight
    )
      return;
    const scale = Math.min(2, devicePixelRatio);
    const w = Math.round(box.width * scale),
      h = Math.round(box.height * scale);
    for (const buffer of [canvas, surface, texture.canvas]) {
      if (buffer.width !== w) buffer.width = w;
      if (buffer.height !== h) buffer.height = h;
    }
    texture.setTransform(
      scale,
      0,
      0,
      scale,
      -box.left * scale,
      -box.top * scale,
    );
    texture.clearRect(box.left, box.top, box.width, box.height);
    drawBackdrop(texture, box);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      texture.canvas,
    );
    gl.viewport(0, 0, w, h);
    gl.uniform2f(size, box.width, box.height);
    gl.uniform1f(
      dark,
      Number(
        document.documentElement.dataset.theme === "dark" ||
          !!canvas.closest(".pv-room"),
      ),
    );
    gl.uniform1f(dock, Number(!!canvas.closest("nav")));
    gl.uniform2f(light, x, y);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    target.clearRect(0, 0, w, h);
    target.drawImage(surface, 0, 0);
    canvas.dataset.render = "glsl";
  };
}

// Only the intersecting photo and plot are sampled. System backdrop blur
// composites the rest of the live page, including the Three.js view.
function drawBackdrop(ctx: CanvasRenderingContext2D, box: DOMRect) {
  const intersects = (r: DOMRect) => r.bottom > box.top && r.top < box.bottom;
  const photo = document.querySelector<HTMLImageElement>(".pv-art > img");
  if (photo?.naturalWidth) {
    const r = photo.getBoundingClientRect();
    if (intersects(r)) {
      const scale = Math.min(
        r.width / photo.naturalWidth,
        r.height / photo.naturalHeight,
      );
      const w = photo.naturalWidth * scale,
        h = photo.naturalHeight * scale;
      // Canvas samples the raw photo before the portrait's CSS lighting.
      ctx.save();
      if (
        photo.dataset.plant === "ficus" &&
        document.documentElement.dataset.theme === "dark"
      )
        ctx.globalAlpha = 0.35;
      ctx.drawImage(
        photo,
        r.left + (r.width - w) / 2,
        r.top + (r.height - h) / 2,
        w,
        h,
      );
      ctx.restore();
    }
  }
  const plot = document.querySelector(".pv-bars");
  if (plot && intersects(plot.getBoundingClientRect())) {
    plot.querySelectorAll("i").forEach((bar) => {
      const r = bar.getBoundingClientRect();
      ctx.fillStyle = getComputedStyle(bar, "::before").backgroundColor;
      ctx.fillRect(r.left, r.top, r.width, r.height);
    });
  }
}

let renderer: ReturnType<typeof createRenderer> | undefined;
export function drawGlass(
  target: CanvasRenderingContext2D,
  x: number,
  y: number,
) {
  try {
    if (renderer === undefined) renderer = createRenderer();
    renderer?.(target, x, y);
  } catch {
    renderer = null;
  }
}
