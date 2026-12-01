"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { saoPauloNow } from "../lib/local-time";
import {
  ClientSelect,
  Feedback,
  useClients,
  validCode,
  validDate,
} from "./components";

const technicianKey = "service-os:last-technician";
const clientKey = "service-os:last-client";
const actions = [
  ["abrir", "Abrir OS", "Informe o início do atendimento."],
  ["intervalos", "Apontar Intervalo", "Registre pausas e retornos."],
  ["texto", "Texto OS", "Descreva o serviço realizado."],
  ["fechar", "Fechar OS", "Salve a hora final ou conclua."],
  ["cancelar", "Cancelar OS", "Cancele uma OS aberta ou fechada."],
  ["consultar", "Consultar OSs", "Pesquise apontamentos por mês."],
] as const;

export default function Home() {
  const router = useRouter();
  const [technician, setTechnician] = useState("");
  const [client, setClient] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState("");
  const { clients, loading, error: clientsError, retry } = useClients();
  useEffect(() => {
    const selectedDate = new URLSearchParams(window.location.search).get(
      "date"
    );
    setDate(
      selectedDate && validDate(selectedDate)
        ? selectedDate
        : saoPauloNow().date
    );
    try {
      const savedTechnician = localStorage.getItem(technicianKey) ?? "";
      const uppercaseTechnician = savedTechnician.toUpperCase();
      setTechnician(uppercaseTechnician);
      if (savedTechnician !== uppercaseTechnician)
        localStorage.setItem(technicianKey, uppercaseTechnician);
      setClient(localStorage.getItem(clientKey) ?? "");
    } catch {
      setStorageError(
        "Não foi possível acessar as últimas seleções neste navegador."
      );
    }
  }, []);
  function remember(key: string, value: string) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      setStorageError("");
    } catch {
      setStorageError(
        "Não foi possível salvar as últimas seleções neste navegador."
      );
    }
  }
  function go(flow: string) {
    if (
      flow !== "consultar" &&
      (!validCode(technician) || !validCode(client) || !validDate(date))
    ) {
      setError("Informe um código de técnico válido, o cliente e a data.");
      return;
    }
    if (technician && !validCode(technician)) {
      setError("O código do técnico deve ter até cinco caracteres.");
      return;
    }
    const params = new URLSearchParams();
    if (technician) params.set("technicianCode", technician);
    if (client) params.set("clientCode", client);
    if (date) params.set("date", date);
    router.push(`/${flow}?${params}`);
  }
  return (
    <main className="shell">
      <header className="hero">
        <p className="eyebrow">APONTAMENTO DE SERVIÇO</p>
        <h1>Ordens de serviço</h1>
        <p>Organize seus atendimentos e acompanhe cada etapa.</p>
      </header>
      <section className="panel" aria-labelledby="selection-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">SELEÇÃO ATUAL</p>
            <h2 id="selection-title">Dados do atendimento</h2>
          </div>
        </div>
        <div className="fields-grid">
          <label className="field">
            <span>Código do técnico</span>
            <input
              value={technician}
              onChange={(event) => {
                const value = event.target.value.toUpperCase();
                setTechnician(value);
                remember(technicianKey, value);
              }}
              placeholder="Até 5 caracteres"
              autoComplete="off"
              autoCapitalize="characters"
            />
          </label>
          <ClientSelect
            value={client}
            onChange={(value) => {
              setClient(value);
              remember(clientKey, value);
            }}
            clients={clients}
          />
          <label className="field">
            <span>Data da OS</span>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
        </div>
        {loading && <p className="hint">Carregando clientes...</p>}
        <Feedback message={clientsError} />
        {clientsError && (
          <button className="secondary" type="button" onClick={retry}>
            Tentar carregar clientes novamente
          </button>
        )}
        <Feedback message={storageError} type="warning" />
        <Feedback message={error} />
      </section>
      <section className="actions-section" aria-labelledby="actions-title">
        <div>
          <p className="eyebrow">O QUE DESEJA FAZER?</p>
          <h2 id="actions-title">Ações</h2>
        </div>
        <div className="action-grid">
          {actions.map(([flow, title, description], index) => (
            <button
              type="button"
              className="action-card"
              key={flow}
              onClick={() => go(flow)}
            >
              <span className="action-number">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span>
                <strong>{title}</strong>
                <small>{description}</small>
              </span>
              <span className="arrow" aria-hidden="true">
                →
              </span>
            </button>
          ))}
        </div>
      </section>
      <p className="footer-note">
        Seus apontamentos são salvos pela API. Neste dispositivo, apenas os
        códigos selecionados são lembrados.
      </p>
    </main>
  );
}
