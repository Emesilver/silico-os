import { ServiceOrder } from "./api";

function minutes(time: string): number {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}
function isTime(value: string | null | undefined): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):(00|15|30|45)$/.test(value);
}

function closingResult(
  order: ServiceOrder,
  closingTime: string | null
): { error: string } | { totalMinutes: number } {
  if (!order.openingTime || !order.text?.trim())
    return { error: "Preencha a abertura e o texto da OS antes de fechar." };
  if (!isTime(order.openingTime) || !isTime(closingTime))
    return { error: "Informe horários de abertura e fechamento válidos." };
  const opening = minutes(order.openingTime);
  const closing = minutes(closingTime);
  if (closing <= opening)
    return { error: "O fechamento deve ser posterior à abertura." };
  const intervals: { start: number; end: number }[] = [];
  for (const interval of order.intervals) {
    if (!interval.start || !interval.end)
      return { error: "Preencha início e fim de todos os intervalos." };
    if (!isTime(interval.start) || !isTime(interval.end))
      return { error: "Informe horários válidos para os intervalos." };
    const start = minutes(interval.start);
    const end = minutes(interval.end);
    if (start >= end)
      return { error: "O início de cada intervalo deve ser anterior ao fim." };
    if (start < opening || end > closing)
      return { error: "Os intervalos devem estar entre a abertura e o fechamento." };
    intervals.push({ start, end });
  }
  intervals.sort((a, b) => a.start - b.start);
  if (
    intervals.some(
      (interval, i) => i > 0 && interval.start < intervals[i - 1].end
    )
  )
    return { error: "Os intervalos não podem se sobrepor." };
  return {
    totalMinutes: closing - opening - intervals.reduce((total, interval) => total + interval.end - interval.start, 0),
  };
}

export function closingError(
  order: ServiceOrder,
  closingTime: string
): string | null {
  const result = closingResult(order, closingTime);
  return "error" in result ? result.error : null;
}

export function closedOrderTotalMinutes(order: ServiceOrder): number {
  const result = closingResult(order, order.closingTime);
  if ("error" in result)
    throw new Error(`OS ${order.referenceCode}: ${result.error}`);
  return result.totalMinutes;
}
