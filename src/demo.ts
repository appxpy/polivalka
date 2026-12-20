import { commandError, type Command, type State } from "../shared/api";
import { initial } from "../shared/initial";
export function example(): State {
  const s = initial();
  s.online = true;
  s.lastSeen = Date.now();
  s.device.clock = true;
  s.device.msPerMl = 75;
  s.channels = ["Фикус", "Монстера", "Бонсай"].map((name, id) => ({
    name,
    id,
    available: true,
    openUs: 1500,
    closedUs: 1920,
  }));
  s.rules = s.channels.map(({ id }) => ({
    id: id + 1,
    channel: id,
    minute: 510 + id * 60,
    days: [85, 42, 127][id],
    ml: [100, 180, 60][id],
    enabled: true,
  }));
  s.history = s.channels
    .flatMap(({ id }) =>
      [110, 50, 100, 80, 120, 75, 60].map((ml, i) => ({
        channel: id,
        at: Date.now() - i * 86400000 - 60000,
        text: "Полив завершён",
        ml: ml + id * 15,
      })),
    )
    .sort((a, b) => b.at - a.at);
  return s;
}
export class Demo {
  state: State;
  start = 0;
  end = 0;
  ml?: number;
  constructor() {
    this.state = example();
  }
  update(now = Date.now()) {
    const s = this.state,
      d = s.device;
    s.lastSeen = now;
    if (!this.end) return;
    if (now >= this.end) {
      s.history.unshift({
        at: now,
        channel: d.activeChannel!,
        text:
          d.mode === "measure"
            ? "Замер отменён"
            : d.mode === "valveTest"
              ? "Клапан проверен"
              : "Полив завершён",
        ml: this.ml,
      });
      this.finish();
    } else {
      d.pump = now >= this.start && d.mode !== "valveTest";
      d.phase = d.pump ? "pumping" : "opening";
      d.remainingMs = this.end - Math.max(now, this.start);
    }
  }
  finish() {
    const d = this.state.device;
    this.end = 0;
    this.ml = undefined;
    d.pump = false;
    d.phase = "idle";
    d.activeChannel = null;
    d.mode = null;
    d.remainingMs = null;
    delete d.draft;
  }
  apply(c: Command) {
    const s = this.state,
      d = s.device;
    const err = commandError(c, s);
    if (err) throw Error(err);
    const id = c.channel,
      p = s.channels.find((x) => x.id === id)!;
    switch (c.type) {
      case "plantAdd":
        s.channels.push({
          id,
          name: c.payload.name,
          openUs: 1500,
          closedUs: 1920,
          available: true,
        });
        break;
      case "plantRemove":
        s.channels = s.channels.filter((x) => x.id !== id);
        break;
      case "rename":
        p.name = c.payload.name;
        break;
      case "valve":
        Object.assign(p, c.payload);
        break;
      case "tuneBegin":
        d.phase = "tuning";
        d.activeChannel = id;
        d.draft = { openUs: p.openUs, closedUs: p.closedUs, closed: false };
        break;
      case "tunePreview":
        d.draft!.closed = c.payload.closed;
        d.draft![c.payload.closed ? "closedUs" : "openUs"] += c.payload.delta;
        break;
      case "tuneSave":
        p.openUs = d.draft!.openUs;
        p.closedUs = d.draft!.closedUs;
        this.finish();
        break;
      case "tuneCancel":
        this.finish();
        break;
      case "stop":
        this.finish();
        d.paused = true;
        break;
      case "resume":
        d.paused = false;
        break;
      case "tank":
        d.empty = d.manualEmpty = !!c.value;
        if (d.empty) this.finish();
        break;
      case "timezone":
        d.utcOffset = c.value;
        break;
      case "ruleSet": {
        let n = c.payload.id;
        if (!n) {
          n = 1;
          while (s.rules.some((r) => r.id === n)) n++;
        }
        s.rules = s.rules.filter((r) => r.id !== n);
        s.rules.push({ ...c.payload, id: n, channel: id });
        break;
      }
      case "ruleDelete":
        s.rules = s.rules.filter((r) => r.id !== c.value);
        break;
      case "measureStop":
        d.measuredMs = Math.max(1, Date.now() - this.start);
        this.finish();
        break;
      case "calibrate":
        d.msPerMl = Math.round(d.measuredMs! / c.value);
        d.measuredMs = null;
        break;
      default:
        if (d.phase !== "idle") throw Error("Дождись окончания полива");
        this.start = Date.now() + 500;
        d.activeChannel = id;
        d.mode = c.type === "water" ? "volume" : c.type;
        d.measuredMs = null;
        this.ml = c.type === "water" ? c.value : undefined;
        this.end =
          this.start +
          (c.type === "water"
            ? c.value * d.msPerMl!
            : c.type === "timed"
              ? c.value * 1000
              : c.type === "measure"
                ? 60000
                : 700);
        this.update();
    }
    s.result = { id: c.id, ok: true, message: "Готово" };
  }
}
