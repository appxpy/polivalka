import fragment from "./glass.frag?raw";

const vertex = `#version 300 es
out vec2 uv;
void main(){
  vec2 corner=vec2((gl_VertexID<<1)&2, gl_VertexID&2);
  uv=vec2(corner.x,1.-corner.y);
  gl_Position=vec4(corner*2.-1.,0.,1.);
}`;

// The portrait renders directly to WebGL. The dock snapshots a small texture
// of the page on demand, since its background also includes DOM elements.
function createRenderer(lens?: HTMLCanvasElement) {
  const surface = lens ?? document.createElement("canvas");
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
  const sampler = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, sampler);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  const size = gl.getUniformLocation(program, "size");
  const dock = gl.getUniformLocation(program, "dock");
  const dark = gl.getUniformLocation(program, "dark");
  const light = gl.getUniformLocation(program, "light");
  const imageRect = gl.getUniformLocation(program, "imageRect");
  const imageAlpha = gl.getUniformLocation(program, "imageAlpha");
  const texture = lens
    ? null
    : document.createElement("canvas").getContext("2d");
  if (!lens && !texture) return null;
  let source = "";
  function dispose() {
    gl!.deleteTexture(sampler);
    gl!.deleteProgram(program);
  }
  function draw(canvas: HTMLCanvasElement, x: number, y: number) {
    const gpu = gl!;
    const box = canvas.getBoundingClientRect();
    if (
      box.width < 2 ||
      box.height < 2 ||
      (!lens && (box.bottom < 0 || box.top > innerHeight))
    )
      return;
    const scale = Math.min(2, devicePixelRatio);
    const w = Math.round(box.width * scale),
      h = Math.round(box.height * scale);
    for (const buffer of texture
      ? [canvas, surface, texture.canvas]
      : [canvas]) {
      if (buffer.width !== w) buffer.width = w;
      if (buffer.height !== h) buffer.height = h;
    }
    if (texture) {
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
      gpu.texImage2D(
        gpu.TEXTURE_2D,
        0,
        gpu.RGBA,
        gpu.RGBA,
        gpu.UNSIGNED_BYTE,
        texture.canvas,
      );
      gpu.uniform4f(imageRect, 0, 0, 1, 1);
      gpu.uniform1f(imageAlpha, 1);
    } else {
      const photo = canvas
        .closest(".pv-portrait")
        ?.querySelector<HTMLImageElement>(".pv-art > img");
      const loaded = photo?.complete && photo.naturalWidth ? photo : null;
      const next = loaded?.currentSrc || "empty";
      if (source !== next) {
        if (loaded) {
          gpu.texImage2D(
            gpu.TEXTURE_2D,
            0,
            gpu.RGBA,
            gpu.RGBA,
            gpu.UNSIGNED_BYTE,
            loaded,
          );
        } else {
          gpu.texImage2D(
            gpu.TEXTURE_2D,
            0,
            gpu.RGBA,
            1,
            1,
            0,
            gpu.RGBA,
            gpu.UNSIGNED_BYTE,
            null,
          );
        }
        source = next;
      }
      if (loaded) {
        const r = loaded.getBoundingClientRect();
        const fit = Math.min(
          r.width / loaded.naturalWidth,
          r.height / loaded.naturalHeight,
        );
        const width = loaded.naturalWidth * fit;
        const height = loaded.naturalHeight * fit;
        gpu.uniform4f(
          imageRect,
          (r.left - box.left + (r.width - width) / 2) / box.width,
          (r.top - box.top + (r.height - height) / 2) / box.height,
          width / box.width,
          height / box.height,
        );
        const dim =
          loaded.dataset.plant !== "monstera" &&
          document.documentElement.dataset.theme === "dark";
        gpu.uniform1f(
          imageAlpha,
          Number(getComputedStyle(loaded).opacity) * (dim ? 0.35 : 1),
        );
      } else {
        gpu.uniform4f(imageRect, 0, 0, 1, 1);
        gpu.uniform1f(imageAlpha, 0);
      }
    }
    gpu.viewport(0, 0, w, h);
    gpu.uniform2f(size, box.width, box.height);
    gpu.uniform1f(
      dark,
      Number(
        document.documentElement.dataset.theme === "dark" ||
          !!canvas.closest(".pv-room"),
      ),
    );
    gpu.uniform1f(dock, Number(!!canvas.closest("nav")));
    gpu.uniform2f(light, x, y);
    gpu.clear(gpu.COLOR_BUFFER_BIT);
    gpu.drawArrays(gpu.TRIANGLES, 0, 3);
    if (texture) {
      const target = canvas.getContext("2d")!;
      target.clearRect(0, 0, w, h);
      target.drawImage(surface, 0, 0);
    }
    if (!canvas.dataset.render) canvas.dataset.render = "glsl";
  }
  return { draw, dispose };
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
        photo.dataset.plant !== "monstera" &&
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

export function createGlass(canvas: HTMLCanvasElement, dock: boolean) {
  try {
    return createRenderer(dock ? undefined : canvas);
  } catch {
    return null;
  }
}
