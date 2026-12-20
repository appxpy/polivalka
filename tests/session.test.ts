import test from "node:test";
import assert from "node:assert/strict";
import { decodeJwt } from "jose";
test(
  "owner session, origin, device isolation, revocation",
  { skip: !process.env.TEST_LOCAL },
  async () => {
    const origin = "http://127.0.0.1:8799";
    const login = (key: string) =>
      fetch(origin + "/api/login", {
        method: "POST",
        headers: { origin, Authorization: "Bearer " + key },
      });
    assert.equal((await login(process.env.DEVICE_TOKEN!)).status, 401);
    const r = await login(process.env.OWNER_TOKEN!);
    assert.equal(r.status, 204);
    const h = r.headers.get("set-cookie")!;
    for (const flag of [
      "HttpOnly",
      "Secure",
      "SameSite=Strict",
      "Max-Age=7776000",
      "Path=/",
    ])
      assert(h.includes(flag));
    const cookie = h.split(";")[0];
    const jwt = decodeJwt(cookie.split("=")[1]);
    assert.equal(jwt.exp! - jwt.iat!, 7776000);
    const call = async (path = "state", value = cookie, site = origin) =>
      (
        await fetch(origin + "/api/" + path, {
          method: path === "state" ? "GET" : "POST",
          headers: { cookie: value, origin: site },
        })
      ).status;
    assert.equal(await call(), 200);
    assert.equal(await call("state", cookie + "x"), 401);
    assert.equal(await call("sync"), 401);
    assert.equal(await call("commands", cookie, "https://example.org"), 403);
    assert.equal(await call("logout"), 204);
    assert.equal(await call(), 401);
  },
);
