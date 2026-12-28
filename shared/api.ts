import { z } from "zod";

const integer = (min: number, max: number) => z.int().min(min).max(max);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const channel = integer(0, 4);
const name = z
  .string()
  .min(1)
  .max(47)
  .refine(
    (s) =>
      s.trim().length > 0 &&
      !/[\u0000-\u001f\u007f]/u.test(s) &&
      new TextEncoder().encode(s).length <= 47,
    "Имя должно занимать от 1 до 47 байт UTF-8 и не содержать управляющих символов",
  );
const dose = integer(1, 500);
const sample = integer(1, 5000);
const offset = integer(-720, 840);
const slot = integer(1, 16);
const pulse = integer(1000, 2000);
const points = { openUs: pulse, closedUs: pulse };
const schedule = {
  minute: integer(0, 1439),
  days: integer(1, 127),
  ml: dose,
  enabled: z.boolean(),
};
const plant = z.strictObject({ name });

const command = <T extends string, S extends z.ZodRawShape>(
  type: T,
  fields: S,
) => z.strictObject({ id, channel, type: z.literal(type), ...fields });

export const commandSchema = z.discriminatedUnion("type", [
  command("water", { value: dose }),
  command("timed", { value: integer(1, 300) }),
  command("stop", {}),
  command("resume", {}),
  command("measure", { value: sample }),
  command("measureStop", {}),
  command("calibrate", { value: sample }),
  command("valveTest", {}),
  command("valve", {
    payload: z
      .strictObject(points)
      .refine((p) => p.openUs !== p.closedUs, "Положения должны отличаться"),
  }),
  command("tuneBegin", {}),
  command("tunePreview", {
    payload: z.strictObject({ closed: z.boolean(), delta: integer(-100, 100) }),
  }),
  command("tuneSave", {}),
  command("tuneCancel", {}),
  command("plantAdd", { payload: plant }),
  command("plantRemove", {}),
  command("rename", { payload: plant }),
  command("tank", { value: integer(0, 1) }),
  command("timezone", { value: offset }),
  command("ruleSet", {
    payload: z.strictObject({ id: integer(0, 16), ...schedule }),
  }),
  command("ruleDelete", { value: slot }),
]);

export const resultSchema = z.strictObject({
  id,
  ok: z.boolean(),
  message: z.string(),
});

const firmware = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
const deviceSchema = z.strictObject({
  firmwareVersion: firmware.optional(),
  otaTarget: firmware.optional(),
  pingMs: z.int().nonnegative().optional(),
  servos: z
    .array(
      z.strictObject({
        lastUs: integer(1000, 2000).nullable(),
        pwm: z.boolean().nullable(),
      }),
    )
    .max(5)
    .optional(),
  phase: z.enum([
    "idle",
    "preparing",
    "opening",
    "pumping",
    "draining",
    "releasing",
    "fault",
    "tuning",
  ]),
  activeChannel: channel.nullable(),
  mode: z.enum(["volume", "timed", "measure", "valveTest"]).nullable(),
  draft: z.strictObject({ ...points, closed: z.boolean() }).optional(),
  pump: z.boolean(),
  paused: z.boolean(),
  empty: z.boolean(),
  manualEmpty: z.boolean(),
  sensor: z.boolean(),
  clock: z.boolean(),
  utcOffset: offset,
  queued: integer(0, 8),
  msPerMl: integer(1, 60000).nullable(),
  remainingMs: integer(0, 300000).nullable(),
  measuredMs: integer(1, 59999).nullable(),
});

const channelSchema = z.strictObject({
  id: channel,
  name,
  available: z.boolean(),
  openUs: integer(0, 2000),
  closedUs: integer(0, 2000),
});
const ruleSchema = z.strictObject({ id: slot, channel, ...schedule });
const eventSchema = z.strictObject({
  at: z.int().nonnegative(),
  channel,
  text: z.string(),
  ml: z.int().nonnegative().optional(),
});
const uniqueIds = (items: { id: number }[]) =>
  new Set(items.map((item) => item.id)).size === items.length;
export const snapshotSchema = z.strictObject({
  device: deviceSchema,
  channels: z.array(channelSchema).max(5).refine(uniqueIds, "Повтор канала"),
  rules: z.array(ruleSchema).max(16).refine(uniqueIds, "Повтор правила"),
  history: z.array(eventSchema),
});

export type Command = z.infer<typeof commandSchema>;
export type Result = z.infer<typeof resultSchema>;
export type Device = z.infer<typeof deviceSchema>;
export type Channel = z.infer<typeof channelSchema>;
export type Event = z.infer<typeof eventSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type PingSample = { at: number; ms: number };
export type State = Snapshot & {
  pingHistory: PingSample[];
  online: boolean;
  lastSeen: number | null;
  pending: Command | null;
  result: Result | null;
};

// Worker checks the last snapshot. The controller must recheck its live state before acting.
export function commandError(c: Command, s: Snapshot): string | null {
  const d = s.device;
  if (d.otaTarget && c.type !== "stop") return "Идёт обновление прошивки";
  const selected = s.channels.find((p) => p.id === c.channel);
  const busy = d.phase !== "idle" || d.pump || d.queued > 0;
  const idleOnly = busy ? "Дождись освобождения контроллера" : null;
  const badDose = "Полив превысит 300 секунд";
  const noCalibration = "Сначала измерь расход";
  const checkDose = (ml: number) =>
    d.msPerMl === null
      ? noCalibration
      : ml * d.msPerMl > 300000
        ? badDose
        : null;

  switch (c.type) {
    case "stop":
    case "tank":
    case "resume":
      return null;
    case "timezone":
      return idleOnly;
    case "plantAdd":
      if (selected) return "Канал уже занят";
      return idleOnly;
  }
  if (!selected) return "Растение не найдено";
  switch (c.type) {
    case "rename":
      return idleOnly;
    case "plantRemove":
      if (s.rules.some((r) => r.channel === c.channel))
        return "Сначала удали расписания растения";
      return idleOnly;
    case "ruleDelete":
      return s.rules.some((r) => r.id === c.value && r.channel === c.channel)
        ? idleOnly
        : "Правило не найдено";
    case "valve":
      return idleOnly;
  }
  if (!selected.available) return "На этом канале отключён клапан";
  switch (c.type) {
    case "tuneSave":
    case "tuneCancel":
    case "tunePreview": {
      if (d.phase !== "tuning" || d.activeChannel !== c.channel)
        return "Настройка этого клапана не активна";
      if (c.type === "tuneCancel") return null;
      if (!d.draft || d.pump) return "Нет данных для настройки клапана";
      if (c.type === "tuneSave")
        return d.draft.openUs === d.draft.closedUs
          ? "Положения должны отличаться"
          : null;
      const next =
        (c.payload.closed ? d.draft.closedUs : d.draft.openUs) +
        c.payload.delta;
      return next < 1000 || next > 2000
        ? "Импульс вне диапазона 1000–2000 мкс"
        : null;
    }
    case "tuneBegin":
      return idleOnly;
    case "ruleSet":
      if (c.payload.id === 0 && s.rules.length >= 16)
        return "Все 16 правил заняты";
      if (
        c.payload.id !== 0 &&
        !s.rules.some((r) => r.id === c.payload.id && r.channel === c.channel)
      )
        return "Правило не найдено";
      return idleOnly ?? checkDose(c.payload.ml);
    case "measureStop":
      return d.mode === "measure" &&
        d.activeChannel === c.channel &&
        d.pump &&
        d.phase === "pumping"
        ? null
        : "Нет активного замера";
    case "calibrate": {
      if (idleOnly) return idleOnly;
      if (!d.measuredMs) return "Нет завершённого замера";
      const ratio = Math.round(d.measuredMs / c.value);
      if (!ratio) return "Проверь объём и длительность замера";
      return s.rules.some((r) => r.ml * ratio > 300000)
        ? "Проверь длительность поливов в расписании"
        : null;
    }
    case "timed":
    case "water":
    case "measure":
    case "valveTest":
      if (d.paused) return "Сними паузу";
      if (d.empty) return "Проверь воду в баке";
      if (d.phase === "fault") return "Ошибка контроллера";
      if (c.type !== "water") return idleOnly;
      if (d.phase === "tuning" || (d.mode && d.mode !== "volume"))
        return "Контроллер занят";
      return d.queued >= 8 ? "Очередь заполнена" : checkDose(c.value);
  }
}
