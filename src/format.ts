export function plantPortrait(name: string) {
  if (/бонс|bonsai/i.test(name)) return "bonsai";
  if (/фикус|ficus/i.test(name)) return "ficus";
  if (/монстер|monstera/i.test(name)) return "monstera";
  return null;
}
export const letters = "ABCDE";
export const letter = (i: number) => letters[i];
export const days = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
export const pad = (n: number) => String(n).padStart(2, "0");
export const clock = (minute: number) =>
  pad(Math.floor(minute / 60)) + ":" + pad(minute % 60);
export const zone = (m: number) =>
  "UTC" + (m < 0 ? "−" : "+") + clock(Math.abs(m));
export const phases = {
  idle: "Ожидание",
  preparing: "Подготовка",
  opening: "Открытие клапана",
  pumping: "Идёт полив",
  draining: "Стекание воды",
  releasing: "Открытие клапанов",
  fault: "Ошибка контроллера",
  tuning: "Настройка клапана",
};
export const displayTime = (ms: number) =>
  (ms / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 3 }) + " с";
