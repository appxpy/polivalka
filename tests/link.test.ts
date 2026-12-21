import { test } from "node:test";
import assert from "node:assert/strict";
import { linkAt } from "../src/link";
test("button grace period expires exactly 60 seconds after last heartbeat", () => {
  const s = { online: true, lastSeen: 1000 };
  assert.equal(linkAt(null, 1000), "offline");
  assert.equal(linkAt({ ...s, lastSeen: null }, 1000), "offline");
  assert.equal(linkAt(s, 10999), "live");
  assert.equal(linkAt(s, 11000), "delayed");
  assert.equal(linkAt({ ...s, online: false }, 7000), "delayed");
  assert.equal(linkAt({ ...s, online: false }, 60999), "delayed");
  assert.equal(linkAt(s, 61000), "offline");
  assert.equal(linkAt({ ...s, lastSeen: 61000 }, 61000), "live");
});
test("panel stalls are distinct from controller loss even with phone clock skew", () => {
  const s = {
    online: true,
    lastSeen: 1000,
    receivedAt: 16000,
    clockOffset: -15000,
  };
  assert.equal(linkAt(s, 20999), "live");
  assert.equal(linkAt(s, 21000), "stale");
  assert.equal(linkAt(s, 75999), "stale");
  assert.equal(linkAt(s, 76000), "offline");
  assert.equal(linkAt({ ...s, receivedAt: 30000 }, 30000), "delayed");
});
