import { useState, useContext, useLayoutEffect, useRef } from "react";
import { LinkContext } from "./link";
import {
  commandError,
  commandSchema,
  type Command,
  type Rule,
  type State,
} from "../shared/api";

type WithoutId<T> = T extends Command ? Omit<T, "id"> : never;
export type CommandInput = WithoutId<Command>;
export type Send = (command: CommandInput) => Promise<void>;
type Payload = Extract<Command, { payload: unknown }>["payload"];

export const titles = {
  select: "Растения",
  plantAdd: "Добавить растение",
  rename: "Название растения",
  plantRemove: "Удалить растение?",
  water: "Разовый полив",
  ruleSet: "Расписание",
  ruleDelete: "Удалить полив?",
  measure: "Измерить расход",
  calibrate: "Сохранить замер",
  valve: "Импульсы клапана",
  valveTest: "Проверить клапан?",
  timezone: "Время контроллера",
  tank: "Отметка бака",
  tuneBegin: "Настройка клапана",
};

export type Dialog = { panel: keyof typeof titles; rule?: Rule };
export type Controller = ReturnType<typeof useController>;

export function useController(s: State, send: Send, home: () => void) {
  const d = s.device;
  const [chosen, choose] = useState(0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, fail] = useState("");
  const [waiting, wait] = useState<Command["type"] | null>(null);
  const plant = s.channels.find((p) => p.id === chosen) ?? s.channels[0];
  const id = plant?.id ?? 0;
  const active = d.activeChannel ?? id;
  const slots = [0, 1, 2, 3, 4].filter(
    (i) => !s.channels.some((p) => p.id === i),
  );
  const rules = s.rules
    .filter((r) => r.channel === id)
    .sort((a, b) => a.minute - b.minute);
  const offline = useContext(LinkContext) === "offline";
  const blocked = offline || !!waiting || !!s.pending || !!d.otaTarget;
  const busy = d.phase !== "idle" || d.queued > 0;
  const running = busy && d.phase !== "fault";
  useLayoutEffect(() => {
    if (running) {
      setDialog(null);
      window.scrollTo(0, 0);
    }
  }, [running]);
  const maxMl = d.msPerMl ? Math.min(500, Math.floor(300000 / d.msPerMl)) : 0;

  function show(panel: Dialog["panel"], rule?: Rule) {
    fail("");
    setDialog({ panel, rule });
  }
  function close() {
    setDialog(null);
  }
  function dismiss() {
    close();
    fail("");
  }

  // Stop may supersede another command. Ignore late results from the original request.
  const serial = useRef(0);
  async function issue(
    type: Command["type"],
    args: { value?: number; payload?: Payload } = {},
    channel = id,
  ) {
    if ((blocked && type !== "stop") || offline) return;
    const parsed = commandSchema.safeParse({
      type,
      channel,
      ...args,
      id: "ui",
    });
    if (!parsed.success) {
      fail(
        type === "rename" || type === "plantAdd"
          ? "Укажи имя до 47 байт без управляющих символов."
          : type === "valve"
            ? "Импульсы должны отличаться."
            : "Проверь значения и допустимые пределы.",
      );
      return;
    }
    const reason = commandError(parsed.data, s);
    if (reason) {
      fail(reason);
      return;
    }
    const ticket = ++serial.current;
    wait(type);
    fail("");
    try {
      const { id: _, ...command } = parsed.data;
      await send(command);
      if (ticket !== serial.current) return;
      close();
      if (type === "plantAdd") {
        choose(channel);
        home();
      }
      if (type === "plantRemove") home();
    } catch (e) {
      if (ticket === serial.current)
        fail(e instanceof Error ? e.message : "Нет ответа контроллера");
    } finally {
      if (ticket === serial.current) wait(null);
    }
  }

  return {
    state: s,
    plant,
    id,
    active,
    slots,
    rules,
    offline,
    blocked,
    busy,
    running,
    maxMl,
    waiting,
    issue,
    choose,
    show,
    close,
    dismiss,
    dialog,
    error,
    clearError: () => fail(""),
  };
}
