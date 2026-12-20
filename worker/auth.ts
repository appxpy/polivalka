import { SignJWT, jwtVerify } from "jose";
type Env = {
  DB: D1Database;
  OWNER_TOKEN: string;
  DEVICE_TOKEN: string;
  JWT_SECRET: string;
};
const age = 90 * 86400,
  name = "__Host-polivalka",
  issuer = "polivalka",
  audience = "panel",
  subject = "owner";
function cookie(value: string) {
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      "Set-Cookie":
        name +
        "=" +
        value +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
        (value ? age : 0),
    },
  });
}
export async function authorize(req: Request, env: Env) {
  const url = new URL(req.url),
    path = url.pathname,
    post = req.method === "POST";
  const deny = (status = 401) =>
    Response.json(
      { error: "Проверь ключ доступа" },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  const keys = [env.OWNER_TOKEN, env.DEVICE_TOKEN, env.JWT_SECRET];
  if (keys.some((k) => !k || k.length < 32) || new Set(keys).size !== 3)
    return deny(503);
  const bearer = req.headers.get("Authorization");
  const matches = (secret: string) => {
    const enc = new TextEncoder(),
      a = enc.encode(bearer || ""),
      b = enc.encode("Bearer " + secret);
    return (
      a.length === b.length &&
      (
        crypto.subtle as SubtleCrypto & {
          timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
        }
      ).timingSafeEqual(a, b)
    );
  };
  if (path === "/api/sync") return matches(env.DEVICE_TOKEN) ? null : deny();
  const origin = req.headers.get("Origin");
  if (origin && origin !== url.origin) return deny(403);
  const key = new TextEncoder().encode(env.JWT_SECRET),
    now = Math.floor(Date.now() / 1000);
  if (path === "/api/login") {
    if (!post || !origin || !matches(env.OWNER_TOKEN)) return deny();
    const id = crypto.randomUUID();
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subject)
      .setJti(id)
      .setIssuedAt(now)
      .setExpirationTime(now + age)
      .sign(key);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE expires<=?").bind(now),
      env.DB.prepare("INSERT INTO sessions VALUES(?,?)").bind(id, now + age),
    ]);
    return cookie(jwt);
  }
  if (bearer !== null)
    return matches(env.OWNER_TOKEN) && path !== "/api/logout" ? null : deny();
  if (post && !origin) return deny(403);
  const token = req.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((x) => x.startsWith(name + "="))
    ?.slice(name.length + 1);
  const logout = post && path === "/api/logout";
  const verified = token
    ? await jwtVerify(token, key, {
        algorithms: ["HS256"],
        issuer,
        audience,
        subject,
        maxTokenAge: age,
        requiredClaims: ["jti", "exp", "iat"],
      }).catch(() => null)
    : null;
  const id = verified?.payload.jti;
  if (logout) {
    if (id)
      await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(id).run();
    return cookie("");
  }
  if (
    !id ||
    !(await env.DB.prepare("SELECT 1 FROM sessions WHERE id=? AND expires>?")
      .bind(id, now)
      .first())
  )
    return deny();
  return null;
}
