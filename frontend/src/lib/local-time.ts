const saoPauloFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function saoPauloNow(instant: Date = new Date()): {
  date: string;
  time: string;
} {
  if (!Number.isFinite(instant.getTime())) {
    throw new Error("Data e hora inválidas");
  }
  const parts = Object.fromEntries(
    saoPauloFormatter.formatToParts(instant).map(({ type, value }) => [
      type,
      value,
    ]),
  );
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const quarter = Math.floor(minutes / 15) * 15;
  const elapsedMilliseconds =
    (minutes - quarter) * 60_000 +
    Number(parts.second) * 1_000 +
    instant.getUTCMilliseconds();
  const rounded = Math.min(
    quarter + (elapsedMilliseconds > 5 * 60_000 ? 15 : 0),
    23 * 60 + 45,
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${String(Math.floor(rounded / 60)).padStart(2, "0")}:${String(
      rounded % 60,
    ).padStart(2, "0")}`,
  };
}
