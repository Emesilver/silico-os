import { afterEach, beforeEach, expect, it } from "@jest/globals";
import { ApiError, getTechnicianSummary, listOrders, ServiceOrder } from "./api";
import { formatMinutes, generateStatement } from "./statement";

declare const jest: typeof import("@jest/globals").jest;

jest.mock("./api", () => {
  const actual = jest.requireActual<typeof import("./api")>("./api");
  return { ...actual, listOrders: jest.fn(), getTechnicianSummary: jest.fn() };
});

const originalTax = process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL;
const receiving = { type: "receiving", clientCode: "C1", month: "2026-11", hourlyRate: "10,01" } as const;
const payment = { type: "payment", clientCode: "C1", month: "2026-11", technicianCode: "T1" } as const;
const base: ServiceOrder = {
  id: "1",
  technicianCode: "T1",
  clientCode: "C1",
  date: "2026-11-02",
  referenceCode: "AB02",
  status: "fechada",
  openingTime: "08:00",
  closingTime: "09:00",
  intervals: [{ start: "08:15", end: "08:30" }],
  text: "serviço",
  cancellationReason: null,
  notificationState: "none",
  createdAt: "2026-11-02T12:00:00Z",
  updatedAt: "2026-11-02T12:00:00Z",
};

beforeEach(() => {
  jest.mocked(listOrders).mockReset();
  jest.mocked(getTechnicianSummary).mockReset();
  jest.mocked(getTechnicianSummary).mockImplementation(async (code) => ({ code, name: `Nome ${code}` }));
  process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL = "12.5";
});
afterEach(() => {
  if (originalTax === undefined) delete process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL;
  else process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL = originalTax;
});

it("busca todas as páginas, ordena OSs, consulta nomes distintos e calcula com precisão", async () => {
  jest.mocked(listOrders)
    .mockResolvedValueOnce({ items: [{ ...base, id: "2", date: "2026-11-03" }], nextCursor: "abc" })
    .mockResolvedValueOnce({
      items: [base, { ...base, id: "3", status: "cancelada" }],
      nextCursor: null,
    });
  const result = await generateStatement(receiving);
  expect(jest.mocked(listOrders).mock.calls).toEqual([
    [{ clientCode: "C1", year: "2026", month: "11" }, undefined],
    [{ clientCode: "C1", year: "2026", month: "11", cursor: "abc" }, undefined],
  ]);
  expect(jest.mocked(getTechnicianSummary)).toHaveBeenCalledTimes(1);
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") throw new Error("Extrato bloqueado inesperadamente");
  expect(result.lines.map((line) => [line.order.id, line.technicianName, line.minutes])).toEqual([
    ["1", "Nome T1", 45],
    ["2", "Nome T1", 45],
  ]);
  expect(result.totalMinutes).toBe(90);
  expect(formatMinutes(result.totalMinutes)).toBe("1h 30min");
  expect(result.money).toEqual({
    hourlyRate: "R$ 10,01",
    subtotal: "R$ 15,02",
    taxPercentage: "12.5",
    taxAmount: "R$ 1,88",
    total: "R$ 16,89",
  });
});

it("conta rascunhos em todas as páginas e não consulta nomes ou calcula OSs fechadas", async () => {
  const draft = { ...base, status: "rascunho" as const, openingTime: null };
  jest.mocked(listOrders)
    .mockResolvedValueOnce({ items: [draft, { ...base, closingTime: null }], nextCursor: "abc" })
    .mockResolvedValueOnce({ items: [{ ...draft, id: "2" }], nextCursor: null });
  expect(await generateStatement(receiving)).toEqual({ kind: "blocked", draftCount: 2 });
  expect(getTechnicianSummary).not.toHaveBeenCalled();
});

it("resolve cada técnico distinto uma vez e inclui nomes de diferentes técnicos", async () => {
  jest.mocked(listOrders).mockResolvedValue({
    items: [base, { ...base, id: "2", technicianCode: "T2" }, { ...base, id: "3" }],
    nextCursor: null,
  });
  const result = await generateStatement(receiving);
  expect(getTechnicianSummary).toHaveBeenCalledTimes(2);
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") throw new Error("Extrato bloqueado inesperadamente");
  expect(result.lines.map((line) => line.technicianName)).toEqual(["Nome T1", "Nome T2", "Nome T1"]);
});

it("filtra pagamento por técnico cadastrado sem exigir imposto", async () => {
  delete process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL;
  jest.mocked(listOrders).mockResolvedValue({ items: [base], nextCursor: null });
  const result = await generateStatement(payment);
  expect(getTechnicianSummary).toHaveBeenCalledWith("T1", undefined);
  expect(listOrders).toHaveBeenCalledWith(
    { clientCode: "C1", year: "2026", month: "11", technicianCode: "T1" },
    undefined
  );
  expect(result).toMatchObject({ kind: "ready", totalMinutes: 45 });
  expect(result).not.toHaveProperty("money");
});

it("retorna zero quando há apenas OSs canceladas e aceita imposto e valor zero", async () => {
  process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL = "0";
  jest.mocked(listOrders).mockResolvedValue({ items: [{ ...base, status: "cancelada" }], nextCursor: null });
  const result = await generateStatement({ ...receiving, hourlyRate: "0" });
  expect(result).toMatchObject({
    kind: "ready",
    lines: [],
    totalMinutes: 0,
    money: { hourlyRate: "R$ 0,00", subtotal: "R$ 0,00", taxAmount: "R$ 0,00", total: "R$ 0,00" },
  });
});

it.each(["", " ", "-1", "NaN", "Infinity", "1e2"])("rejeita imposto inválido %s sem consultar a API", async (tax) => {
  process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL = tax;
  await expect(generateStatement(receiving)).rejects.toThrow("NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL");
  expect(listOrders).not.toHaveBeenCalled();
});

it("rejeita imposto ausente no recebimento", async () => {
  delete process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL;
  await expect(generateStatement(receiving)).rejects.toThrow("NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL");
});

it.each(["", "-1", "abc", "Infinity"])("rejeita valor da hora inválido %s", async (hourlyRate) => {
  await expect(generateStatement({ ...receiving, hourlyRate })).rejects.toThrow("valor da hora");
  expect(listOrders).not.toHaveBeenCalled();
});

it.each([
  { clientCode: "" },
  { month: "2026-13" },
  { month: "0000-11" },
  { technicianCode: "" },
])("rejeita filtros inválidos antes da consulta", async (change) => {
  await expect(generateStatement({ ...payment, ...change })).rejects.toThrow(/válido/);
  expect(listOrders).not.toHaveBeenCalled();
  expect(getTechnicianSummary).not.toHaveBeenCalled();
});

it.each(["", "!", "abc"])("rejeita cursor inválido ou repetido: %s", async (cursor) => {
  jest.mocked(listOrders).mockResolvedValue({ items: [], nextCursor: cursor });
  await expect(generateStatement(receiving)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("não retorna resultado parcial quando uma página ou consulta de técnico falha", async () => {
  jest.mocked(listOrders)
    .mockResolvedValueOnce({ items: [base], nextCursor: "abc" })
    .mockRejectedValueOnce(new ApiError("NETWORK_ERROR", "Falha na consulta."));
  await expect(generateStatement(receiving)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  jest.mocked(listOrders).mockResolvedValueOnce({ items: [base], nextCursor: null });
  jest.mocked(getTechnicianSummary).mockRejectedValueOnce(new ApiError("NOT_FOUND", "Técnico não encontrado.", 404));
  await expect(generateStatement(receiving)).rejects.toMatchObject({ code: "NOT_FOUND" });
  jest.mocked(getTechnicianSummary).mockRejectedValueOnce(new ApiError("NOT_FOUND", "Técnico não encontrado.", 404));
  await expect(generateStatement(payment)).rejects.toMatchObject({ code: "NOT_FOUND" });
});

it.each([
  { clientCode: "C2" },
  { date: "2026-12-01" },
  { date: "2026-11-31" },
  { technicianCode: "T2" },
])("rejeita OS fora dos filtros de pagamento", async (change) => {
  jest.mocked(listOrders).mockResolvedValue({ items: [{ ...base, ...change }], nextCursor: null });
  await expect(generateStatement(payment)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  { openingTime: null },
  { openingTime: "08:05" },
  { closingTime: null },
  { closingTime: "07:00" },
  { intervals: [{ start: "08:15" }] },
  { intervals: [{ start: "08:15", end: "08:45" }, { start: "08:30", end: "09:00" }] },
  { intervals: [{ start: "07:45", end: "08:15" }] },
])("rejeita horários ou intervalos inválidos em OS fechada", async (change) => {
  jest.mocked(listOrders).mockResolvedValue({ items: [{ ...base, ...change }], nextCursor: null });
  await expect(generateStatement(payment)).rejects.toThrow("OS AB02");
});

it("arredonda apenas os resultados monetários finais", async () => {
  jest.mocked(listOrders).mockResolvedValue({ items: [base], nextCursor: null });
  const result = await generateStatement(receiving);
  expect(result).toMatchObject({
    money: { subtotal: "R$ 7,51", taxAmount: "R$ 0,94", total: "R$ 8,45" },
  });
});

it("reproduz o exemplo de recebimento com imposto acrescentado", async () => {
  process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL = "10";
  jest.mocked(listOrders).mockResolvedValue({
    items: [{ ...base, openingTime: "08:00", closingTime: "18:00", intervals: [] }],
    nextCursor: null,
  });
  expect(await generateStatement({ ...receiving, hourlyRate: "100" })).toMatchObject({
    totalMinutes: 600,
    money: { subtotal: "R$ 1.000,00", taxAmount: "R$ 100,00", total: "R$ 1.100,00" },
  });
});
