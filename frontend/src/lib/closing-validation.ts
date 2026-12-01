import { ServiceOrder } from "./api";

function minutes(time: string): number {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}
export function closingError(
  order: ServiceOrder,
  closingTime: string
): string | null {
  if (!order.openingTime || !order.text?.trim())
    return "Preencha a abertura e o texto da OS antes de fechar.";
  const opening = minutes(order.openingTime);
  const closing = minutes(closingTime);
  if (closing <= opening) return "O fechamento deve ser posterior à abertura.";
  const intervals: { start: number; end: number }[] = [];
  for (const interval of order.intervals) {
    if (!interval.start || !interval.end)
      return "Preencha início e fim de todos os intervalos.";
    const start = minutes(interval.start);
    const end = minutes(interval.end);
    if (start >= end)
      return "O início de cada intervalo deve ser anterior ao fim.";
    if (start < opening || end > closing)
      return "Os intervalos devem estar entre a abertura e o fechamento.";
    intervals.push({ start, end });
  }
  intervals.sort((a, b) => a.start - b.start);
  if (
    intervals.some(
      (interval, i) => i > 0 && interval.start < intervals[i - 1].end
    )
  )
    return "Os intervalos não podem se sobrepor.";
  return null;
}
