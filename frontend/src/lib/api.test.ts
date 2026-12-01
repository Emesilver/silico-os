import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";
import { ApiError, findOrder, getTechnicianSummary, listClients, listTechnicians, saveOrder } from "./api";

const originalFetch = global.fetch;
const originalBase = process.env.NEXT_PUBLIC_API_BASE_URL;
const fetchMock = jest.fn<typeof fetch>();
const combination = {
  technicianCode: "T#1",
  clientCode: "C1",
  date: "2026-11-30",
};

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/Prod/";
});
afterEach(() => {
  global.fetch = originalFetch;
  if (originalBase === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
  else process.env.NEXT_PUBLIC_API_BASE_URL = originalBase;
});

function response(status: number, body: object): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

it("consulta a combinação codificada e trata apenas NOT_FOUND como ausência", async () => {
  fetchMock.mockResolvedValueOnce(
    response(404, { code: "NOT_FOUND", message: "Não encontrada." })
  );
  expect(await findOrder(combination)).toBeNull();
  expect(fetchMock.mock.calls[0][0]).toBe(
    "https://api.example.com/Prod/service-orders?technicianCode=T%231&clientCode=C1&date=2026-11-30"
  );
  fetchMock.mockResolvedValueOnce(
    response(400, {
      code: "TECHNICIAN_NOT_FOUND",
      message: "Técnico não encontrado.",
    })
  );
  await expect(findOrder(combination)).rejects.toMatchObject({
    code: "TECHNICIAN_NOT_FOUND",
    status: 400,
  });
});

it("envia somente campos alterados e não mascara erro retornado pela API", async () => {
  fetchMock.mockResolvedValueOnce(
    response(409, { code: "ORDER_STATE_CONFLICT", message: "OS fechada." })
  );
  await expect(
    saveOrder(combination, { text: "serviço" })
  ).rejects.toMatchObject({ code: "ORDER_STATE_CONFLICT" });
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
    ...combination,
    text: "serviço",
  });
});

it("informa falhas de conexão e respostas inválidas", async () => {
  fetchMock.mockRejectedValueOnce(new Error("offline"));
  await expect(listClients()).rejects.toBeInstanceOf(ApiError);
  fetchMock.mockResolvedValueOnce(
    response(200, { items: "inválido", nextCursor: null })
  );
  await expect(listClients()).rejects.toMatchObject({
    code: "INVALID_RESPONSE",
  });
});

it("consulta e valida o resumo público do técnico", async () => {
  fetchMock.mockResolvedValueOnce(response(200, { code: "T#1", name: "Nome" }));
  expect(await getTechnicianSummary("T#1")).toEqual({ code: "T#1", name: "Nome" });
  expect(fetchMock.mock.calls[0][0]).toBe(
    "https://api.example.com/Prod/technicians/T%231/summary"
  );
  fetchMock.mockResolvedValueOnce(response(200, { code: "T2", name: "Outro" }));
  await expect(getTechnicianSummary("T1")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  fetchMock.mockResolvedValueOnce(response(200, { code: "T1", name: " " }));
  await expect(getTechnicianSummary("T1")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  fetchMock.mockResolvedValueOnce(response(404, { code: "NOT_FOUND", message: "Não encontrado." }));
  await expect(getTechnicianSummary("T1")).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
});

it("lista técnicos e rejeita dados inválidos", async () => {
  fetchMock.mockResolvedValueOnce(response(200, {
    items: [{ code: "T1", name: "Nome" }],
    nextCursor: "abc",
  }));
  expect(await listTechnicians()).toEqual({ items: [{ code: "T1", name: "Nome" }], nextCursor: "abc" });
  fetchMock.mockResolvedValueOnce(response(200, { items: [{ code: "T1", name: "" }], nextCursor: null }));
  await expect(listTechnicians("abc")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetchMock.mock.calls[1][0]).toBe("https://api.example.com/Prod/technicians?cursor=abc");
});
