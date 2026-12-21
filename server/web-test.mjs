// Run only inside the temporary Docker network created by test.sh.
import assert from "node:assert/strict";
const base = "http://127.0.0.1:8080/polivalka/web/";
const origin = "https://polivalka.appxpy.com";
async function call(path, status, headers = {}, method = "GET") {
  const response = await fetch(base + path, {
    method,
    headers: { "x-polivalka-origin": process.env.WEB_ORIGIN_KEY, ...headers },
  });
  assert.equal(response.status, status, path);
  return response;
}
assert.equal((await fetch(base)).status, 404);
await call("system", 200);
await call("api/state", 401);
const authorization = "Bearer " + process.env.TEST_OWNER;
await call(
  "api/login",
  401,
  { origin, authorization: authorization + "x" },
  "POST",
);
const login = await call("api/login", 204, { origin, authorization }, "POST");
const header = login.headers.get("set-cookie");
assert.ok(
  ["HttpOnly", "Secure", "SameSite=Strict", "Max-Age=7776000"].every((k) =>
    header.includes(k),
  ),
);
const cookie = header.split(";")[0];
await call("api/state", 200, { cookie });
await call("api/uptime", 200, { cookie });
await call("api/state", 401, { cookie: cookie + "x" });
await call(
  "api/commands",
  403,
  { cookie, origin: "https://example.org" },
  "POST",
);
await call("api/logout", 204, { origin, cookie }, "POST");
await call("api/state", 401, { cookie });
console.log("PostgreSQL web sessions, origin checks and revocation OK");
