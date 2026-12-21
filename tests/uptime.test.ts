import test from "node:test";
import assert from "node:assert/strict";
import { calendar, dayMs as D } from "../src/uptime";
test("uptime excludes unknown history and future time", () => {
  const empty = calendar({ now: 40 * D, since: null, gaps: [] }, 180);
  assert.equal(empty.observed, 0);
  const partial = calendar(
    { now: 40 * D, since: 40 * D - 60000, gaps: [] },
    180,
  );
  assert.equal(partial.observed, 60000);
  assert.equal(partial.days.length, 30);
  assert.equal(partial.days[28].observed, 0);
});
test("split a single outage across local midnight without double counting", () => {
  const midnight = 40 * D - 180 * 60000;
  const m = calendar(
    {
      now: midnight + 45000,
      since: midnight - 2 * D,
      gaps: [[midnight - 30000, null]],
    },
    180,
  );
  assert.equal(m.count, 1);
  assert.equal(m.down, 75000);
  assert.equal(m.days[28].down, 30000);
  assert.equal(m.days[28].intervals[0].ongoing, false);
  assert.equal(m.days[29].down, 45000);
  assert.equal(m.days[29].intervals[0].ongoing, true);
});
test("clip old and recovered outages to the 30-day calendar window", () => {
  const m = calendar(
    {
      now: 40 * D + 55,
      since: 0,
      gaps: [
        [0, 1],
        [10 * D, 11 * D + 10],
        [40 * D, 40 * D + 45],
      ],
    },
    0,
  );
  assert.equal(m.count, 2);
  assert.equal(m.down, 55);
  assert.equal(m.observed, 29 * D + 55);
});
