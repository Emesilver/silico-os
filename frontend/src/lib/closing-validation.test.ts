import { expect, it } from "@jest/globals";
import { ServiceOrder } from "./api";
import { closingError } from "./closing-validation";

const order: ServiceOrder = {
  id: "id",
  technicianCode: "T1",
  clientCode: "C1",
  date: "2026-11-30",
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

it("aceita intervalos adjacentes mesmo fora de ordem", () => {
  expect(
    closingError(
      { ...order, intervals: [{ start: "12:30", end: "13:00" }, { start: "12:00", end: "12:30" }] },
      "17:00",
    ),
  ).toBeNull();
});
it.each([
  [{ text: " " }, "17:00"],
  [{ openingTime: null }, "17:00"],
  [{}, "08:00"],
  [{ intervals: [{ start: "10:00" }] }, "17:00"],
  [{ intervals: [{ start: "10:00", end: "10:00" }] }, "17:00"],
  [{ intervals: [{ start: "07:45", end: "09:00" }] }, "17:00"],
  [{ intervals: [{ start: "16:00", end: "17:15" }] }, "17:00"],
  [{ intervals: [{ start: "10:00", end: "11:00" }, { start: "10:45", end: "11:15" }] }, "17:00"],
])("rejeita fechamento sem os dados e limites necessários", (changes, time) => {
  expect(closingError({ ...order, ...changes }, time)).not.toBeNull();
});
