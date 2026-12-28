import type { State } from "./api";
export function initial(): State {
  return {
    online: false,
    lastSeen: null,
    pingHistory: [],
    result: null,
    pending: null,
    channels: [],
    history: [],
    rules: [],
    device: {
      phase: "idle",
      activeChannel: null,
      mode: null,
      pump: false,
      paused: false,
      empty: false,
      manualEmpty: false,
      sensor: false,
      clock: false,
      utcOffset: 180,
      queued: 0,
      msPerMl: null,
      remainingMs: null,
      measuredMs: null,
    },
  };
}
