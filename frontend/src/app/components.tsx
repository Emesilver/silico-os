"use client";

import { useEffect, useState } from "react";
import { ApiError, Client, listClients } from "../lib/api";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Ocorreu um erro inesperado.";
}

export function validCode(value: string): boolean {
  return value.trim().length > 0 && Array.from(value).length <= 5;
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000"))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export function useClients() {
  const [clients, setClients] = useState<Client[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const all: Client[] = [];
        const seen = new Set<string>();
        let cursor: string | undefined;
        do {
          const result = await listClients(cursor, controller.signal);
          all.push(...result.items);
          cursor = result.nextCursor ?? undefined;
          if (cursor && seen.has(cursor))
            throw new ApiError(
              "INVALID_RESPONSE",
              "Paginação de clientes inválida."
            );
          if (cursor) seen.add(cursor);
        } while (cursor);
        if (!controller.signal.aborted) setClients(all);
      } catch (error) {
        if (!controller.signal.aborted) setError(errorMessage(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);
  return {
    clients,
    loading,
    error,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function ClientSelect({
  value,
  onChange,
  clients,
  label = "Cliente",
}: {
  value: string;
  onChange: (value: string) => void;
  clients: Client[];
  label?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Selecione um cliente</option>
        {value && !clients.some((client) => client.code === value) && (
          <option value={value}>{value} (não encontrado na lista)</option>
        )}
        {clients.map((client) => (
          <option key={client.code} value={client.code}>
            {client.code} — {client.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export type TimeParts = { hour: string; minute: string };
export function timeParts(value?: string | null): TimeParts {
  if (!value) return { hour: "", minute: "" };
  const [hour, minute] = value.split(":");
  return { hour, minute };
}
export function timeValue(value: TimeParts): string | null {
  if (!value.hour && !value.minute) return null;
  if (!value.hour || !value.minute)
    throw new Error("Selecione a hora e os minutos.");
  return `${value.hour}:${value.minute}`;
}

export function TimeField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: TimeParts;
  onChange: (value: TimeParts) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="time-field" disabled={disabled}>
      <legend>{label}</legend>
      <div className="time-inputs">
        <label className="field">
          <span>Hora</span>
          <select
            aria-label={`${label} — hora`}
            value={value.hour}
            onChange={(event) =>
              onChange({ ...value, hour: event.target.value })
            }
          >
            <option value="">--</option>
            {Array.from({ length: 24 }, (_, i) =>
              String(i).padStart(2, "0")
            ).map((hour) => (
              <option key={hour} value={hour}>
                {hour}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Minutos</span>
          <select
            aria-label={`${label} — minutos`}
            value={value.minute}
            onChange={(event) =>
              onChange({ ...value, minute: event.target.value })
            }
          >
            <option value="">--</option>
            {["00", "15", "30", "45"].map((minute) => (
              <option key={minute} value={minute}>
                {minute}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="text-button"
          onClick={() => onChange(timeParts())}
        >
          Limpar
        </button>
      </div>
    </fieldset>
  );
}

export function Feedback({
  message,
  type = "error",
}: {
  message: string;
  type?: "error" | "success" | "warning";
}) {
  if (!message) return null;
  return (
    <div
      className={`feedback ${type}`}
      role={type === "error" ? "alert" : "status"}
    >
      {message}
    </div>
  );
}
