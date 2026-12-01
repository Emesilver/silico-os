import { beforeEach, describe, expect, it } from "@jest/globals";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import Home from "./page";
import { Consultation, OrderWorkflow } from "./workflow";
import * as api from "../lib/api";

declare const jest: typeof import("@jest/globals").jest;

const push = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
jest.mock("../lib/api", () => {
  const actual = jest.requireActual<typeof import("../lib/api")>("../lib/api");
  return {
    ...actual,
    listClients: jest.fn(),
    findOrder: jest.fn(),
    getOrder: jest.fn(),
    saveOrder: jest.fn(),
    closeOrder: jest.fn(),
    cancelOrder: jest.fn(),
    listOrders: jest.fn(),
  };
});

const selection = {
  technicianCode: "T1",
  clientCode: "C1",
  date: "2026-11-30",
};
const order: api.ServiceOrder = {
  id: "c65ba5ef-96b8-4bdb-ae3b-f76db4d676ed",
  ...selection,
  referenceCode: "AB30",
  status: "rascunho",
  openingTime: "08:00",
  closingTime: null,
  intervals: [],
  text: "serviço",
  cancellationReason: null,
  notificationState: "none",
  createdAt: "2026-11-30T12:00:00Z",
  updatedAt: "2026-11-30T12:00:00Z",
};

beforeEach(() => {
  jest.resetAllMocks();
  localStorage.clear();
  jest.mocked(api.listClients).mockResolvedValue({
    items: [{ code: "C1", name: "Cliente" }],
    nextCursor: null,
  });
  jest.mocked(api.findOrder).mockResolvedValue(order);
});

describe("página principal", () => {
  it("restaura e salva apenas os códigos e navega com a seleção", async () => {
    localStorage.setItem("service-os:last-technician", "T1");
    localStorage.setItem("service-os:last-client", "C1");
    render(<Home />);
    await screen.findByRole("option", { name: "C1 — Cliente" });
    expect(
      (screen.getByLabelText("Código do técnico") as HTMLInputElement).value
    ).toBe("T1");
    expect((screen.getByLabelText("Cliente") as HTMLSelectElement).value).toBe(
      "C1"
    );
    fireEvent.change(screen.getByLabelText("Código do técnico"), {
      target: { value: "T2" },
    });
    fireEvent.change(screen.getByLabelText("Data da OS"), {
      target: { value: "2026-11-30" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Abrir OS/ }));
    expect(push).toHaveBeenCalledWith(
      "/abrir?technicianCode=T2&clientCode=C1&date=2026-11-30"
    );
    expect(localStorage.length).toBe(2);
    expect(localStorage.getItem("service-os:last-technician")).toBe("T2");
    expect(localStorage.getItem("service-os:last-client")).toBe("C1");
  });
  it("impede navegação com código inválido", async () => {
    render(<Home />);
    await screen.findByRole("option", { name: "C1 — Cliente" });
    fireEvent.change(screen.getByLabelText("Código do técnico"), {
      target: { value: "123456" },
    });
    fireEvent.change(screen.getByLabelText("Cliente"), {
      target: { value: "C1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Texto OS/ }));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("código");
  });
});

describe("fluxos de OS", () => {
  it("preenche o horário de abertura ao iniciar uma nova OS", async () => {
    jest.mocked(api.findOrder).mockResolvedValue(null);
    render(<OrderWorkflow flow="abrir" selection={selection} />);
    const hour = (await screen.findByLabelText(
      "Hora de abertura — hora"
    )) as HTMLSelectElement;
    const minute = screen.getByLabelText(
      "Hora de abertura — minutos"
    ) as HTMLSelectElement;
    expect(hour.value).toMatch(/^\d{2}$/);
    expect(["00", "15", "30", "45"]).toContain(minute.value);
  });

  it("salva intervalos incompletos sem sobrescrever outros campos", async () => {
    jest.mocked(api.saveOrder).mockResolvedValue({
      ...order,
      intervals: [{ start: "12:15", end: null }],
    });
    render(<OrderWorkflow flow="intervalos" selection={selection} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "+ Adicionar intervalo" })
    );
    fireEvent.change(screen.getByLabelText("Início do intervalo 1 — hora"), {
      target: { value: "12" },
    });
    fireEvent.change(screen.getByLabelText("Início do intervalo 1 — minutos"), {
      target: { value: "15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(api.saveOrder).toHaveBeenCalledWith(selection, {
        intervals: [{ start: "12:15", end: null }],
      })
    );
    expect(await screen.findByText("Apontamento salvo.")).toBeTruthy();
  });

  it("distingue salvar hora de fechar e valida intervalos antes de notificar", async () => {
    jest
      .mocked(api.findOrder)
      .mockResolvedValue({ ...order, intervals: [{ start: "12:00" }] });
    jest.mocked(api.saveOrder).mockResolvedValue({
      ...order,
      intervals: [{ start: "12:00" }],
      closingTime: "17:00",
    });
    render(<OrderWorkflow flow="fechar" selection={selection} />);
    fireEvent.change(
      await screen.findByLabelText("Hora de fechamento — hora"),
      { target: { value: "17" } }
    );
    fireEvent.change(screen.getByLabelText("Hora de fechamento — minutos"), {
      target: { value: "00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await screen.findByText("Apontamento salvo.");
    expect(api.saveOrder).toHaveBeenCalledWith(selection, {
      closingTime: "17:00",
    });
    expect(api.closeOrder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Fechar OS" }));
    expect(screen.getByRole("alert").textContent).toContain("início e fim");
    expect(api.closeOrder).not.toHaveBeenCalled();
  });

  it("avisa sobre resultado desconhecido e exige confirmação para nova tentativa", async () => {
    jest
      .mocked(api.closeOrder)
      .mockRejectedValueOnce(
        new api.ApiError(
          "NOTIFICATION_RESULT_UNKNOWN",
          "Resultado desconhecido.",
          503
        )
      )
      .mockResolvedValueOnce({
        ...order,
        closingTime: "17:00",
        status: "fechada",
      });

    jest.mocked(api.getOrder).mockResolvedValue({
      ...order,
      closingTime: "17:00",
      notificationState: "result_unknown",
    });
    render(<OrderWorkflow flow="fechar" selection={selection} />);
    fireEvent.change(
      await screen.findByLabelText("Hora de fechamento — hora"),
      { target: { value: "17" } }
    );
    fireEvent.change(screen.getByLabelText("Hora de fechamento — minutos"), {
      target: { value: "00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fechar OS" }));
    await screen.findByText(/resultado do envio anterior é desconhecido/i);
    fireEvent.click(screen.getByRole("button", { name: "Fechar OS" }));
    expect(api.closeOrder).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Fechar OS" }));
    await screen.findByText("OS fechada e notificação aceita para envio.");
    expect(api.closeOrder).toHaveBeenCalledTimes(2);
  });

  it("mantém o aviso de duplicidade quando a resposta é perdida mesmo se o estado consultado for none", async () => {
    jest
      .mocked(api.closeOrder)
      .mockRejectedValue(new api.ApiError("NETWORK_ERROR", "Conexão perdida."));
    jest.mocked(api.getOrder).mockResolvedValue(order);
    render(<OrderWorkflow flow="fechar" selection={selection} />);
    fireEvent.change(
      await screen.findByLabelText("Hora de fechamento — hora"),
      { target: { value: "17" } }
    );
    fireEvent.change(screen.getByLabelText("Hora de fechamento — minutos"), {
      target: { value: "00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fechar OS" }));
    await screen.findByText(/resultado do envio anterior é desconhecido/i);
    fireEvent.click(screen.getByRole("button", { name: "Fechar OS" }));
    expect(api.closeOrder).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain(
      "risco de envio duplicado"
    );
  });

  it("permite cancelar OS fechada com motivo e apresenta revisão manual", async () => {
    jest
      .mocked(api.findOrder)
      .mockResolvedValue({ ...order, status: "fechada" });
    jest
      .mocked(api.cancelOrder)
      .mockRejectedValue(
        new api.ApiError(
          "NOTIFICATION_STATE_UNCERTAIN",
          "É necessária intervenção manual.",
          503
        )
      );
    jest.mocked(api.getOrder).mockResolvedValue({
      ...order,
      status: "fechada",
      notificationState: "manual_review_required",
    });
    render(<OrderWorkflow flow="cancelar" selection={selection} />);
    fireEvent.change(await screen.findByLabelText("Motivo do cancelamento"), {
      target: { value: "motivo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar OS" }));
    await screen.findByText(/exige revisão administrativa/i);
    expect(api.cancelOrder).toHaveBeenCalledWith(order.id, "motivo");
    expect(
      (screen.getByRole("button", { name: "Cancelar OS" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });
});

it("consulta e pagina resultados, inclusive cancelados, com os mesmos filtros", async () => {
  jest
    .mocked(api.listOrders)
    .mockResolvedValueOnce({ items: [order], nextCursor: "proxima" })
    .mockResolvedValueOnce({
      items: [{ ...order, id: "outra", status: "cancelada" }],
      nextCursor: null,
    });
  render(<Consultation selection={selection} />);
  await screen.findByRole("option", { name: "C1 — Cliente" });
  fireEvent.click(screen.getByRole("button", { name: "Consultar" }));
  fireEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
  await screen.findByText("cancelada");
  expect(api.listOrders).toHaveBeenNthCalledWith(1, {
    year: "2026",
    month: "11",
    technicianCode: "T1",
    clientCode: "C1",
  });
  expect(api.listOrders).toHaveBeenNthCalledWith(2, {
    year: "2026",
    month: "11",
    technicianCode: "T1",
    clientCode: "C1",
    cursor: "proxima",
  });
});
