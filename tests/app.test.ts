import test from "node:test";
import assert from "node:assert/strict";
import { Demo } from "../src/demo";
import { commandSchema, snapshotSchema, commandError } from "../shared/api";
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
test(
  "Worker + local D1: roles, delivery once, stop priority, results",
  { skip: !process.env.TEST_LOCAL },
  async () => {
    const owner = process.env.OWNER_TOKEN!,
      device = process.env.DEVICE_TOKEN!;
    const call = (path: string, token: string, body?: unknown) =>
      fetch("http://127.0.0.1:8799/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const { device: d, channels, rules, history } = new Demo().state;
    const snapshot = snapshotSchema.parse({
      device: d,
      channels,
      rules,
      history,
    });
    const sync = (result?: unknown) =>
      call("sync", device, { snapshot, result });
    const send = (type: string, params = {}) =>
      call("commands", owner, {
        type,
        id: crypto.randomUUID(),
        channel: 0,
        ...params,
      });
    assert.equal((await call("state", device)).status, 401);
    assert.equal((await call("sync", owner, { snapshot })).status, 401);
    assert.equal((await sync()).status, 200);
    assert.equal((await send("timed", { value: 301 })).status, 400);
    const id = crypto.randomUUID();
    assert.equal((await send("timed", { id, value: 4 })).status, 202);
    assert.equal((await send("timed", { value: 6 })).status, 409);
    const first: any = await (await sync()).json();
    assert.equal(first.command.id, id);
    assert.deepEqual(await (await sync()).json(), { command: null });
    const result = { id, ok: true, message: "OK" };
    await sync(result);
    const state: any = await (await call("state", owner)).json();
    assert.equal(state.pending, null);
    assert.deepEqual(state.result, result);
    assert.equal((await send("timed", { id, value: 4 })).status, 409);
    assert.equal((await send("timed", { value: 4 })).status, 202);
    assert.equal((await send("stop")).status, 202);
    const end: any = await (await sync()).json();
    assert.equal(end.command.type, "stop");
    await sync({ ...result, id: end.command.id });
  },
);
