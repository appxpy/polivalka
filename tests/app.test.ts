import test from "node:test";
import assert from "node:assert/strict";
import { Demo } from "../src/demo";
import { commandSchema, commandError } from "../shared/api";
test("five plants, slots, rename, remove and reuse", () => {
  const demo = new Demo();
  for (const channel of [3, 4])
    demo.apply({
      type: "plantAdd",
      id: "add" + channel,
      channel,
      payload: { name: "Мята" },
    });
  assert.equal(demo.state.channels.length, 5);
  assert.throws(() =>
    demo.apply({
      type: "plantAdd",
      id: "again",
      channel: 3,
      payload: { name: "A" },
    }),
  );
  assert.throws(() =>
    demo.apply({ type: "plantRemove", id: "remove", channel: 0 }),
  );
  demo.apply({
    type: "rename",
    id: "rename",
    channel: 4,
    payload: { name: "Лимон" },
  });
  assert.equal(demo.state.channels[4].name, "Лимон");
  demo.apply({ type: "plantRemove", id: "remove", channel: 4 });
  assert.equal(demo.state.channels.length, 4);
  assert(
    !commandSchema.safeParse({
      id: "bad",
      channel: 5,
      type: "water",
      value: 101,
    }).success,
  );
});
test("hold, interlock, dose timer and stop", () => {
  const d = new Demo();
  const cmd = { channel: 0, id: "command" };
  d.apply({ ...cmd, type: "tuneBegin" });
  d.apply({
    ...cmd,
    type: "tunePreview",
    payload: { closed: true, delta: 10 },
  });
  assert.equal(d.state.device.draft?.closedUs, 1930);
  assert(commandError({ ...cmd, type: "water", value: 100 }, d.state));
  d.apply({ ...cmd, type: "tuneSave" });
  d.apply({ ...cmd, type: "timed", value: 5 });
  d.update(d.start + 999);
  assert(d.state.device.pump);
  d.update(d.end);
  assert(!d.state.device.pump);
  d.apply({ ...cmd, type: "stop" });
  assert.throws(() => d.apply({ ...cmd, type: "timed", value: 5 }));
});
