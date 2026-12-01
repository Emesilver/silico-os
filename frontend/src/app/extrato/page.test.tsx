import { afterEach, beforeEach, expect, it } from "@jest/globals";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import StatementPage from "./page";
import * as api from "../../lib/api";

declare const jest: typeof import("@jest/globals").jest;

jest.mock("../../lib/api", () => {
  const actual = jest.requireActual<typeof import("../../lib/api")>("../../lib/api");
  return {
    ...actual,
    listClients: jest.fn(),
    listTechnicians: jest.fn(),
    listOrders: jest.fn(),
    getTechnicianSummary: jest.fn(),
  };
});

const originalTax = process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL;
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const writeText = jest.fn<(text: string) => Promise<void>>();
const order: api.ServiceOrder = {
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
  jest.resetAllMocks();
  process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL = "10";
  jest.mocked(api.listClients).mockResolvedValue({
    items: [{ code: "C1", name: "Cliente" }],
    nextCursor: null,
  });
  jest.mocked(api.listTechnicians).mockResolvedValue({
    items: [{ code: "T1", name: "Técnico T1" }],
    nextCursor: null,
  });
  jest.mocked(api.getTechnicianSummary).mockImplementation(async (code) => ({
    code,
    name: `Técnico ${code}`,
  }));
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(() => {
  if (originalTax === undefined) delete process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL;
  else process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL = originalTax;
  if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});

async function prepare(mode: "receiving" | "payment" = "receiving") {
  render(<StatementPage />);
  await screen.findByRole("option", { name: "C1 — Cliente" });
  if (mode === "payment") fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "C1" } });
  fireEvent.change(screen.getByLabelText("Mês e ano"), { target: { value: "2026-11" } });
  if (mode === "receiving")
    fireEvent.change(screen.getByLabelText("Valor da hora (R$)"), { target: { value: "100,00" } });
  else {
    await screen.findByRole("option", { name: "T1 — Técnico T1" });
    fireEvent.change(screen.getByLabelText("Técnico"), { target: { value: "T1" } });
  }
}

it("apresenta as duas opções e valida dados obrigatórios", async () => {
  render(<StatementPage />);
  await screen.findByRole("option", { name: "C1 — Cliente" });
  expect(screen.getByLabelText("Extrato para recebimento")).toBeTruthy();
  expect(screen.getByLabelText("Extrato para pagamento")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect((await screen.findByRole("alert")).textContent).toContain("válidos");
  expect(api.listOrders).not.toHaveBeenCalled();
});

it("gera recebimento com todas as páginas, nomes, totais e referências repetidas copiáveis", async () => {
  jest.mocked(api.listOrders)
    .mockResolvedValueOnce({
      items: [{ ...order, id: "2", date: "2026-11-03", technicianCode: "T2" }],
      nextCursor: "abc",
    })
    .mockResolvedValueOnce({ items: [order], nextCursor: null });
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  const items = await screen.findAllByRole("listitem");
  expect(within(items[0]).getByText("Data: 02/11/2026")).toBeTruthy();
  expect(within(items[0]).getByText("Técnico: Técnico T1")).toBeTruthy();
  expect(within(items[1]).getByText("Técnico: Técnico T2")).toBeTruthy();
  expect(screen.getByText("Total de horas: 1h 30min")).toBeTruthy();
  expect(screen.getByText("R$ 150,00")).toBeTruthy();
  expect(screen.getByText("R$ 15,00")).toBeTruthy();
  expect(screen.getByText("R$ 165,00")).toBeTruthy();
  expect(screen.getByText("AB02, AB02")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Copiar" }));
  expect(await screen.findByText("Referências copiadas.")).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith("AB02, AB02");
  expect(api.listOrders).toHaveBeenCalledTimes(2);
});

it("apresenta falha de cópia sem ocultar o extrato", async () => {
  jest.mocked(api.listOrders).mockResolvedValue({ items: [order], nextCursor: null });
  writeText.mockRejectedValue(new Error("negado"));
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  fireEvent.click(await screen.findByRole("button", { name: "Copiar" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Não foi possível copiar as referências.");
  expect(screen.getByText("Total de horas: 0h 45min")).toBeTruthy();
});

it("gera pagamento pelo técnico e não apresenta campos financeiros ou referências copiáveis", async () => {
  jest.mocked(api.listOrders).mockResolvedValue({ items: [order], nextCursor: null });
  await prepare("payment");
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect(await screen.findByText("Total de horas: 0h 45min")).toBeTruthy();
  expect(api.getTechnicianSummary).toHaveBeenCalledWith("T1", expect.any(AbortSignal));
  expect(api.listOrders).toHaveBeenCalledWith(
    { clientCode: "C1", year: "2026", month: "11", technicianCode: "T1" },
    expect.any(AbortSignal),
  );
  expect(screen.queryByLabelText("Valor da hora (R$)")).toBeNull();
  expect(screen.queryByText("Total para recebimento")).toBeNull();
  expect(screen.queryByRole("button", { name: "Copiar" })).toBeNull();
});

it("informa falha de configuração de imposto sem bloquear pagamento", async () => {
  delete process.env.NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL;
  jest.mocked(api.listOrders).mockResolvedValue({ items: [order], nextCursor: null });
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect((await screen.findByRole("alert")).textContent).toContain("NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL");
  fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  await screen.findByRole("option", { name: "T1 — Técnico T1" });
  fireEvent.change(screen.getByLabelText("Técnico"), { target: { value: "T1" } });
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect(await screen.findByText("Total de horas: 0h 45min")).toBeTruthy();
});

it("bloqueia pagamento para rascunho do técnico selecionado", async () => {
  jest.mocked(api.listOrders).mockResolvedValue({
    items: [{ ...order, status: "rascunho", openingTime: null }],
    nextCursor: null,
  });
  await prepare("payment");
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Ainda existem 1 OS(s) abertas");
  expect(screen.queryByText(/Total de horas/)).toBeNull();
  expect(api.listOrders).toHaveBeenCalledWith(
    { clientCode: "C1", year: "2026", month: "11", technicianCode: "T1" },
    expect.any(AbortSignal),
  );
});

it("apresenta zero horas quando não há OSs e não oferece cópia", async () => {
  jest.mocked(api.listOrders).mockResolvedValue({ items: [], nextCursor: null });
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect(await screen.findByText("Nenhuma OS encontrada.")).toBeTruthy();
  expect(screen.getByText("Total de horas: 0h 00min")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Copiar" })).toBeNull();
});

it("remove resultado anterior e bloqueia quando há rascunhos em páginas diferentes", async () => {
  jest.mocked(api.listOrders).mockResolvedValueOnce({ items: [order], nextCursor: null });
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  await screen.findByText("Total de horas: 0h 45min");
  jest.mocked(api.listOrders)
    .mockResolvedValueOnce({
      items: [{ ...order, status: "rascunho", openingTime: null }],
      nextCursor: "abc",
    })
    .mockResolvedValueOnce({
      items: [{ ...order, id: "2", status: "rascunho" }],
      nextCursor: null,
    });
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Ainda existem 2 OS(s) abertas");
  expect(screen.queryByText(/Total de horas/)).toBeNull();
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(screen.queryByRole("button", { name: "Copiar" })).toBeNull();
});

it("mostra falhas de consulta e invalida o resultado ao trocar de modalidade", async () => {
  jest.mocked(api.listOrders)
    .mockResolvedValueOnce({ items: [order], nextCursor: null })
    .mockRejectedValueOnce(new Error("Falha na consulta."));
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  await screen.findByText("Total de horas: 0h 45min");
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Falha na consulta.");
  expect(screen.queryByText(/Total de horas/)).toBeNull();
  fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  await screen.findByRole("option", { name: "T1 — Técnico T1" });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("ignora respostas de consultas anteriores após alteração dos filtros", async () => {
  let resolveFirst: (page: api.Page<api.ServiceOrder>) => void = () => {
    throw new Error("Consulta não iniciada");
  };
  jest.mocked(api.listOrders)
    .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect(screen.getByText("Gerando extrato...")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Mês e ano"), { target: { value: "2026-12" } });
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect(await screen.findByText("Nenhuma OS encontrada.")).toBeTruthy();
  await act(async () => resolveFirst({ items: [order], nextCursor: null }));
  expect(screen.getByText("Nenhuma OS encontrada.")).toBeTruthy();
  expect(screen.queryByRole("listitem")).toBeNull();
});

it("ignora a resposta de uma consulta anterior após troca de modalidade", async () => {
  let resolveFirst: (page: api.Page<api.ServiceOrder>) => void = () => {
    throw new Error("Consulta não iniciada");
  };
  jest.mocked(api.listOrders).mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  await act(async () => resolveFirst({ items: [order], nextCursor: null }));
  await screen.findByRole("option", { name: "T1 — Técnico T1" });
  expect(screen.getByLabelText("Técnico")).toBeTruthy();
  expect(screen.queryByText(/Total de horas/)).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("carrega todas as páginas de técnicos e limpa o resultado ao mudar a seleção", async () => {
  jest.mocked(api.listTechnicians)
    .mockResolvedValueOnce({ items: [{ code: "T2", name: "Zeca" }], nextCursor: "abc" })
    .mockResolvedValueOnce({ items: [{ code: "T1", name: "Ana" }], nextCursor: null });
  jest.mocked(api.listOrders).mockResolvedValue({ items: [order], nextCursor: null });
  render(<StatementPage />);
  await screen.findByRole("option", { name: "C1 — Cliente" });
  expect(api.listTechnicians).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  await screen.findByRole("option", { name: "T1 — Ana" });
  expect(screen.getByRole("option", { name: "T2 — Zeca" })).toBeTruthy();
  expect(api.listTechnicians).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "C1" } });
  fireEvent.change(screen.getByLabelText("Mês e ano"), { target: { value: "2026-11" } });
  fireEvent.change(screen.getByLabelText("Técnico"), { target: { value: "T1" } });
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  await screen.findByText("Total de horas: 0h 45min");
  fireEvent.change(screen.getByLabelText("Técnico"), { target: { value: "T2" } });
  expect(screen.queryByText(/Total de horas/)).toBeNull();
});

it("informa falha ao carregar técnicos e permite nova tentativa", async () => {
  jest.mocked(api.listTechnicians)
    .mockRejectedValueOnce(new Error("Falha ao carregar técnicos."))
    .mockResolvedValueOnce({ items: [{ code: "T1", name: "Nome" }], nextCursor: null });
  render(<StatementPage />);
  await screen.findByRole("option", { name: "C1 — Cliente" });
  fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  expect((await screen.findByRole("alert")).textContent).toBe("Falha ao carregar técnicos.");
  expect((screen.getByRole("button", { name: "Gerar extrato" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Tentar carregar técnicos novamente" }));
  expect(await screen.findByRole("option", { name: "T1 — Nome" })).toBeTruthy();
});

it("informa ausência de técnicos e exige seleção antes de gerar pagamento", async () => {
  jest.mocked(api.listTechnicians).mockResolvedValue({ items: [], nextCursor: null });
  render(<StatementPage />);
  await screen.findByRole("option", { name: "C1 — Cliente" });
  fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  expect(await screen.findByText("Nenhum técnico cadastrado.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Gerar extrato" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Selecione um técnico cadastrado.");
  expect(api.listOrders).not.toHaveBeenCalled();
});

it("rejeita paginação repetida de técnicos sem mostrar lista parcial", async () => {
  jest.mocked(api.listTechnicians)
    .mockResolvedValueOnce({ items: [{ code: "T1", name: "Nome" }], nextCursor: "abc" })
    .mockResolvedValueOnce({ items: [], nextCursor: "abc" });
  render(<StatementPage />);
  await screen.findByRole("option", { name: "C1 — Cliente" });
  fireEvent.click(screen.getByLabelText("Extrato para pagamento"));
  expect((await screen.findByRole("alert")).textContent).toBe("Paginação de técnicos inválida.");
  expect(screen.queryByRole("option", { name: "T1 — Nome" })).toBeNull();
});
