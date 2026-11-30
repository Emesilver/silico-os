import { expect, it } from "@jest/globals";
import { saoPauloNow } from "./local-time";

it.each([
  ["2026-01-01T02:05:00.000Z", "2025-12-31", "23:00"],
  ["2026-01-01T02:05:00.001Z", "2025-12-31", "23:15"],
  ["2026-01-01T02:59:59.000Z", "2025-12-31", "23:45"],
  ["2026-01-01T03:00:00.000Z", "2026-01-01", "00:00"],
  ["2026-05-01T13:06:00.000Z", "2026-05-01", "10:15"],
])("calcula data e arredondamento no fuso de São Paulo", (input, date, time) => {
  expect(saoPauloNow(new Date(input))).toEqual({ date, time });
});
