import { getPublicApiBaseUrl } from "./config";

export type Interval = { start?: string | null; end?: string | null };
export type ServiceOrder = {
  id: string;
  technicianCode: string;
  clientCode: string;
  date: string;
  referenceCode: string;
  status: "rascunho" | "fechada" | "cancelada";
  openingTime: string | null;
  closingTime: string | null;
  intervals: Interval[];
  text: string | null;
  cancellationReason: string | null;
  notificationState:
    | "none"
    | "in_progress"
    | "result_unknown"
    | "manual_review_required";
  createdAt: string;
  updatedAt: string;
};
export type Client = { code: string; name: string };
export type TechnicianSummary = { code: string; name: string };
export type Page<T> = { items: T[]; nextCursor: string | null };
export type Combination = {
  technicianCode: string;
  clientCode: string;
  date: string;
};
export type Changes = Partial<
  Pick<ServiceOrder, "openingTime" | "closingTime" | "intervals" | "text">
>;

export class ApiError extends Error {
  constructor(public code: string, message: string, public status?: number) {
    super(message);
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function nullableString(value: unknown): boolean {
  return value === null || typeof value === "string";
}
function isOrder(value: unknown): value is ServiceOrder {
  if (!object(value)) return false;
  return (
    [
      "id",
      "technicianCode",
      "clientCode",
      "date",
      "referenceCode",
      "createdAt",
      "updatedAt",
    ].every((key) => typeof value[key] === "string") &&
    ["rascunho", "fechada", "cancelada"].some(
      (status) => value.status === status
    ) &&
    ["none", "in_progress", "result_unknown", "manual_review_required"].some(
      (state) => value.notificationState === state
    ) &&
    ["openingTime", "closingTime", "text", "cancellationReason"].every((key) =>
      nullableString(value[key])
    ) &&
    Array.isArray(value.intervals) &&
    value.intervals.every(
      (interval: unknown) =>
        object(interval) &&
        (interval.start === undefined || nullableString(interval.start)) &&
        (interval.end === undefined || nullableString(interval.end))
    )
  );
}
function page<T>(value: unknown, guard: (item: unknown) => item is T): Page<T> {
  if (
    !object(value) ||
    !Array.isArray(value.items) ||
    !value.items.every(guard) ||
    !nullableString(value.nextCursor)
  )
    throw new ApiError("INVALID_RESPONSE", "Resposta inválida da API.");
  return { items: value.items, nextCursor: value.nextCursor as string | null };
}
function order(value: unknown): ServiceOrder {
  if (!isOrder(value))
    throw new ApiError("INVALID_RESPONSE", "Resposta inválida da API.");
  return value;
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const url = `${getPublicApiBaseUrl().replace(/\/+$/, "")}${path}`;
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new ApiError(
      "NETWORK_ERROR",
      "Não foi possível conectar à API. Verifique a conexão."
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new ApiError(
      "INVALID_RESPONSE",
      "Não foi possível interpretar a resposta da API.",
      response.status
    );
  }
  if (!response.ok) {
    if (
      object(body) &&
      typeof body.code === "string" &&
      typeof body.message === "string"
    )
      throw new ApiError(body.code, body.message, response.status);
    throw new ApiError(
      "INVALID_RESPONSE",
      "A API retornou um erro inválido.",
      response.status
    );
  }
  return body;
}
function query(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}
const json = (method: string, data: object): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

export async function listClients(
  cursor?: string,
  signal?: AbortSignal
): Promise<Page<Client>> {
  const params = cursor ? `?${query({ cursor })}` : "";
  return page(
    await request(`/clients${params}`, { signal }),
    (value): value is Client =>
      object(value) &&
      typeof value.code === "string" &&
      typeof value.name === "string"
  );
}
export async function listTechnicians(
  cursor?: string,
  signal?: AbortSignal
): Promise<Page<TechnicianSummary>> {
  const params = cursor ? `?${query({ cursor })}` : "";
  return page(
    await request(`/technicians${params}`, { signal }),
    (value): value is TechnicianSummary =>
      object(value) &&
      typeof value.code === "string" &&
      value.code.trim().length > 0 &&
      Array.from(value.code).length <= 5 &&
      typeof value.name === "string" &&
      value.name.trim().length > 0
  );
}
export async function getTechnicianSummary(
  code: string,
  signal?: AbortSignal
): Promise<TechnicianSummary> {
  const value = await request(
    `/technicians/${encodeURIComponent(code)}/summary`,
    { signal }
  );
  if (
    !object(value) ||
    value.code !== code ||
    typeof value.name !== "string" ||
    !value.name.trim()
  )
    throw new ApiError("INVALID_RESPONSE", "Resposta inválida da API.");
  return { code, name: value.name };
}
export async function findOrder(
  combination: Combination,
  signal?: AbortSignal
): Promise<ServiceOrder | null> {
  try {
    return order(
      await request(`/service-orders?${query(combination)}`, { signal })
    );
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 404 &&
      error.code === "NOT_FOUND"
    )
      return null;
    throw error;
  }
}
export async function getOrder(id: string): Promise<ServiceOrder> {
  return order(await request(`/service-orders/${encodeURIComponent(id)}`));
}
export async function saveOrder(
  combination: Combination,
  changes: Changes
): Promise<ServiceOrder> {
  return order(
    await request(
      "/service-orders",
      json("PUT", { ...combination, ...changes })
    )
  );
}
export async function closeOrder(
  id: string,
  closingTime: string
): Promise<ServiceOrder> {
  return order(
    await request(
      `/service-orders/${encodeURIComponent(id)}/close`,
      json("POST", { closingTime })
    )
  );
}
export async function cancelOrder(
  id: string,
  reason: string
): Promise<ServiceOrder> {
  return order(
    await request(
      `/service-orders/${encodeURIComponent(id)}/cancel`,
      json("POST", { reason })
    )
  );
}
export async function listOrders(
  filters: Record<string, string>,
  signal?: AbortSignal
): Promise<Page<ServiceOrder>> {
  return page(
    await request(`/service-orders?${query(filters)}`, { signal }),
    isOrder
  );
}
