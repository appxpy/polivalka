import http from "node:http";
import { createHash, timingSafeEqual, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";
import { gzipSync } from "node:zlib";
import { SignJWT, jwtVerify } from "jose";
import pg from "pg";
const { JWT_SECRET, PANEL_KEY, WEB_ORIGIN_KEY } = process.env;
const keys = [JWT_SECRET, PANEL_KEY, WEB_ORIGIN_KEY];
if (keys.some((k) => !k || k.length < 32) || new Set(keys).size !== keys.length)
  throw Error("Missing or reused key");
const pool = new pg.Pool({
  max: 4,
  connectionTimeoutMillis: 2000,
  statement_timeout: 2000,
});
pool.on("error", () => console.error("Session database unavailable"));
const origin = "https://polivalka.appxpy.com",
  prefix = "/polivalka/web/",
  age = 90 * 86400;
const name = "__Host-polivalka",
  signing = Buffer.from(JWT_SECRET),
  issuer = "polivalka",
  audience = "panel",
  subject = "owner";
const equal = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const files = new Map();
const types = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
};
function load(root, path = "") {
  for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
    const file = path + "/" + entry.name;
    if (entry.isDirectory()) load(root, file);
    if (!entry.isFile()) continue;
    const type = types[extname(file)];
    if (!type) throw Error("Unsupported asset " + file);
    const raw = readFileSync(join(root, file));
    files.set(file, {
      raw,
      type,
      gzip: /^(text|application|image\/svg|model)/.test(type)
        ? gzipSync(raw)
        : null,
    });
  }
}
load("/dist");
if (!files.has("/index.html")) throw Error("Missing index");
async function verify(token) {
  const verified = await jwtVerify(token, signing, {
    algorithms: ["HS256"],
    issuer,
    audience,
    subject,
    maxTokenAge: age,
    requiredClaims: ["jti", "exp", "iat"],
  }).catch(() => null);
  return verified?.payload.jti;
}
async function handler(req, res) {
  const send = (status, data) => {
    res.setHeader("X-Server-Time", String(Date.now()));
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (
    !equal(
      Buffer.from(req.headers["x-polivalka-origin"] || ""),
      Buffer.from(WEB_ORIGIN_KEY),
    ) ||
    !req.url.startsWith(prefix)
  )
    return send(404, {});
  const path = req.url.split("?")[0].slice(prefix.length - 1);
  const post = req.method === "POST";
  if (!path.startsWith("/api/")) {
    if (!["GET", "HEAD"].includes(req.method)) return send(405, {});
    const file =
      files.get(path) ||
      (!extname(path) &&
        !path.startsWith("/assets/") &&
        files.get("/index.html"));
    if (!file) return send(404, {});
    const gz =
      file.gzip && /\bgzip\b/.test(req.headers["accept-encoding"] || "");
    const data = gz ? file.gzip : file.raw;
    if (gz) res.setHeader("Content-Encoding", "gzip");
    res.writeHead(200, {
      "Content-Type": file.type,
      "Content-Length": data.length,
      Vary: "Accept-Encoding",
      "Cache-Control": path.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    });
    return res.end(data);
  }
  const deny = () => send(401, { error: "Проверь ключ доступа" });
  if (
    (req.headers.origin != null && req.headers.origin !== origin) ||
    (post && !req.headers.origin && !req.headers.authorization)
  )
    return send(403, {});
  const bearer = req.headers.authorization;
  const cookie = (value) => {
    res.setHeader(
      "Set-Cookie",
      name +
        "=" +
        value +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
        (value ? age : 0),
    );
    send(204);
  };
  let owner = false;
  if (bearer?.startsWith("Bearer ") && bearer.length >= 39) {
    const hash = createHash("sha256").update(bearer.slice(7)).digest();
    const row = (
      await pool.query("SELECT key_hash FROM panel.owner WHERE singleton")
    ).rows[0];
    owner = !!row && equal(hash, row.key_hash);
  }
  const now = Math.floor(Date.now() / 1000);
  if (path === "/api/login") {
    if (!post || !owner || req.headers.origin !== origin) return deny();
    const id = randomUUID();
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subject)
      .setJti(id)
      .setIssuedAt(now)
      .setExpirationTime(now + age)
      .sign(signing);
    await pool.query(
      "WITH expired AS (DELETE FROM panel.sessions WHERE expires<=$1) INSERT INTO panel.sessions(id,expires) VALUES ($2,$3)",
      [now, id, now + age],
    );
    return cookie(jwt);
  }
  if (bearer !== undefined && (!owner || path === "/api/logout")) return deny();
  if (!owner) {
    const token = req.headers.cookie
      ?.split(/;\s*/)
      .find((x) => x.startsWith(name + "="))
      ?.slice(name.length + 1);
    const id = token && (await verify(token));
    if (post && path === "/api/logout") {
      if (id) await pool.query("DELETE FROM panel.sessions WHERE id=$1", [id]);
      return cookie("");
    }
    if (
      !id ||
      !(
        await pool.query(
          "SELECT 1 FROM panel.sessions WHERE id=$1 AND expires>$2",
          [id, now],
        )
      ).rowCount
    )
      return deny();
  }
  const read =
    req.method === "GET" && ["/api/state", "/api/uptime"].includes(path);
  if (!read && !(post && path === "/api/commands")) return send(404, {});
  let body;
  if (post) {
    if (!req.headers["content-type"]?.includes("application/json"))
      return send(400, {});
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 65536) return send(413, {});
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  const r = await fetch("http://api:8080/polivalka/" + path.slice(5), {
    method: req.method,
    redirect: "error",
    headers: {
      Authorization: "Bearer " + PANEL_KEY,
      "Content-Type": "application/json",
    },
    body,
    signal: AbortSignal.timeout(4500),
  });
  if (![200, 202, 400, 409, 413].includes(r.status))
    return send(503, { error: "Сервер контроллера недоступен" });
  return send(r.status, await r.json());
}
http
  .createServer((req, res) =>
    handler(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(503, { "Cache-Control": "no-store" });
      res.end();
    }),
  )
  .listen(8080);
