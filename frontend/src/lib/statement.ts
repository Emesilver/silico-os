import { ApiError, getTechnicianSummary, listOrders, ServiceOrder } from "./api";
import { closedOrderTotalMinutes } from "./closing-validation";
import { getStatementTaxPercentage } from "./config";
import { validDate } from "./local-time";

type Filters = { clientCode: string; month: string };
export type StatementRequest =
  | (Filters & { type: "receiving"; hourlyRate: string })
  | (Filters & { type: "payment"; technicianCode: string });

type StatementLine = { order: ServiceOrder; minutes: number; technicianName?: string };
type MoneyTotals = {
  hourlyRate: string;
  subtotal: string;
  taxPercentage: string;
  taxAmount: string;
  total: string;
};
export type StatementResult =
  | { kind: "blocked"; draftCount: number }
  | { kind: "ready"; lines: StatementLine[]; totalMinutes: number; money?: MoneyTotals };

type Decimal = { numerator: bigint; denominator: bigint };

function decimal(value: string, message: string): Decimal {
  const text = value.trim().replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(Number(text)))
    throw new Error(message);
  const [whole, fraction = ""] = text.split(".");
  return {
    numerator: BigInt(whole + fraction),
    denominator: BigInt(10) ** BigInt(fraction.length),
  };
}

function money(numerator: bigint, denominator: bigint): string {
  const cents = (numerator * BigInt(100) * BigInt(2) + denominator) / (denominator * BigInt(2));
  const whole = cents / BigInt(100);
  const fraction = String(cents % BigInt(100)).padStart(2, "0");
  return `R$ ${new Intl.NumberFormat("pt-BR").format(whole)},${fraction}`;
}

export function formatMinutes(total: number): string {
  if (!Number.isSafeInteger(total) || total < 0)
    throw new Error("Total de minutos inválido.");
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, "0")}min`;
}

function moneyTotals(totalMinutes: number, rate: Decimal, percentage: string): MoneyTotals {
  const tax = decimal(percentage, "Percentual de imposto inválido.");
  const subtotalNumerator = BigInt(totalMinutes) * rate.numerator;
  const subtotalDenominator = BigInt(60) * rate.denominator;
  const taxNumerator = subtotalNumerator * tax.numerator;
  const taxDenominator = subtotalDenominator * tax.denominator * BigInt(100);
  return {
    hourlyRate: money(rate.numerator, rate.denominator),
    subtotal: money(subtotalNumerator, subtotalDenominator),
    taxPercentage: percentage,
    taxAmount: money(taxNumerator, taxDenominator),
    total: money(subtotalNumerator * tax.denominator * BigInt(100) + taxNumerator, taxDenominator),
  };
}

function validCode(value: string): boolean {
  return value.trim().length > 0 && Array.from(value).length <= 5;
}

export async function generateStatement(
  input: StatementRequest,
  signal?: AbortSignal
): Promise<StatementResult> {
  if (
    !validCode(input.clientCode) ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month) ||
    input.month.startsWith("0000")
  )
    throw new Error("Informe cliente e mês válidos.");
  if (input.type === "payment" && !validCode(input.technicianCode))
    throw new Error("Informe um código de técnico válido.");

  const rate = input.type === "receiving"
    ? decimal(input.hourlyRate, "Informe um valor da hora válido e não negativo.")
    : undefined;
  const percentage = input.type === "receiving" ? getStatementTaxPercentage() : undefined;
  if (input.type === "payment") await getTechnicianSummary(input.technicianCode, signal);

  const filters: Record<string, string> = {
    clientCode: input.clientCode,
    year: input.month.slice(0, 4),
    month: String(Number(input.month.slice(5, 7))),
    ...(input.type === "payment" ? { technicianCode: input.technicianCode } : {}),
  };
  const orders: ServiceOrder[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await listOrders(cursor === null ? filters : { ...filters, cursor }, signal);
    for (const order of page.items) {
      if (
        order.clientCode !== input.clientCode ||
        !validDate(order.date) ||
        !order.date.startsWith(`${input.month}-`) ||
        (input.type === "payment" && order.technicianCode !== input.technicianCode)
      )
        throw new ApiError("INVALID_RESPONSE", "A API retornou uma OS fora dos filtros.");
      orders.push(order);
    }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (!/^[A-Za-z0-9_-]+$/.test(cursor) || seen.has(cursor))
        throw new ApiError("INVALID_RESPONSE", "Paginação de OSs inválida.");
      seen.add(cursor);
    }
  } while (cursor !== null);

  const draftCount = orders.filter((order) => order.status === "rascunho").length;
  if (draftCount) return { kind: "blocked", draftCount };

  const closed = orders.filter((order) => order.status === "fechada");
  closed.sort((a, b) => a.date.localeCompare(b.date));
  const names = new Map<string, string>();
  if (input.type === "receiving") {
    const codes = [...new Set(closed.map((order) => order.technicianCode))];
    const summaries = await Promise.all(codes.map((code) => getTechnicianSummary(code, signal)));
    for (const summary of summaries) names.set(summary.code, summary.name);
  }
  const lines = closed.map((order) => {
    const minutes = closedOrderTotalMinutes(order);
    if (input.type === "payment") return { order, minutes };
    const technicianName = names.get(order.technicianCode);
    if (!technicianName) throw new Error("Nome do técnico não encontrado.");
    return { order, minutes, technicianName };
  });
  const totalMinutes = lines.reduce((total, line) => total + line.minutes, 0);
  if (!Number.isSafeInteger(totalMinutes)) throw new Error("Total de minutos inválido.");
  return {
    kind: "ready",
    lines,
    totalMinutes,
    ...(rate && percentage !== undefined ? { money: moneyTotals(totalMinutes, rate, percentage) } : {}),
  };
}
