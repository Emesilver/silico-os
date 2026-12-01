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

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000"))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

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
