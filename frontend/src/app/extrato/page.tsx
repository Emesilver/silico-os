"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { ClientSelect, errorMessage, Feedback, useClients, useTechnicians } from "../components";
import { formatMinutes, generateStatement, StatementResult } from "../../lib/statement";

type Mode = "receiving" | "payment";

export default function StatementPage() {
  const [mode, setMode] = useState<Mode>("receiving");
  const [client, setClient] = useState("");
  const [month, setMonth] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [technician, setTechnician] = useState("");
  const [result, setResult] = useState<StatementResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copyFeedback, setCopyFeedback] = useState<{ message: string; success: boolean } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const version = useRef(0);
  const { clients, loading, error: clientsError, retry } = useClients();
  const {
    technicians,
    loading: techniciansLoading,
    error: techniciansError,
    retry: retryTechnicians,
  } = useTechnicians(mode === "payment");

  useEffect(() => {
    const requestVersion = version;
    return () => {
      requestVersion.current++;
      controller.current?.abort();
    };
  }, []);

  function invalidate() {
    version.current++;
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setResult(null);
    setError("");
    setCopyFeedback(null);
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    invalidate();
    const requestVersion = version.current;
    const requestController = new AbortController();
    controller.current = requestController;
    setBusy(true);
    try {
      if (mode === "payment" && !technicians.some(({ code }) => code === technician))
        throw new Error("Selecione um técnico cadastrado.");
      const filters = { clientCode: client, month };
      const next = await generateStatement(
        mode === "receiving"
          ? { ...filters, type: "receiving", hourlyRate }
          : { ...filters, type: "payment", technicianCode: technician },
        requestController.signal,
      );
      if (requestVersion !== version.current) return;
      if (mode === "receiving" && next.kind === "ready" && !next.money)
        throw new Error("Os valores do extrato não estão disponíveis.");
      setResult(next);
    } catch (cause) {
      if (requestVersion === version.current) setError(errorMessage(cause));
    } finally {
      if (requestVersion === version.current) {
        controller.current = null;
        setBusy(false);
      }
    }
  }

  const references = result?.kind === "ready"
    ? result.lines.map(({ order }) => order.referenceCode).join(", ")
    : "";

  async function copyReferences() {
    const copyVersion = version.current;
    setCopyFeedback(null);
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Área de transferência indisponível.");
      await navigator.clipboard.writeText(references);
      if (copyVersion === version.current)
        setCopyFeedback({ message: "Referências copiadas.", success: true });
    } catch {
      if (copyVersion === version.current)
        setCopyFeedback({ message: "Não foi possível copiar as referências.", success: false });
    }
  }

  return (
    <main className="shell narrow">
      <header className="hero">
        <p className="eyebrow">APONTAMENTO DE SERVIÇO</p>
        <h1>Extrato mensal</h1>
        <p>Consulte as horas de OSs fechadas por cliente e mês.</p>
      </header>
      <section className="panel" aria-labelledby="statement-title">
        <h2 id="statement-title">Gerar extrato</h2>
        <form className="form-stack" onSubmit={(event) => void generate(event)} noValidate>
          <fieldset className="statement-modes">
            <legend>Tipo de extrato</legend>
            <label>
              <input
                type="radio"
                name="statement-mode"
                checked={mode === "receiving"}
                onChange={() => { invalidate(); setMode("receiving"); }}
              />
              Extrato para recebimento
            </label>
            <label>
              <input
                type="radio"
                name="statement-mode"
                checked={mode === "payment"}
                onChange={() => { invalidate(); setMode("payment"); }}
              />
              Extrato para pagamento
            </label>
          </fieldset>
          <ClientSelect
            value={client}
            onChange={(value) => { invalidate(); setClient(value); }}
            clients={clients}
          />
          {loading && <p className="hint" role="status">Carregando clientes...</p>}
          <Feedback message={clientsError} />
          {clientsError && (
            <button type="button" className="secondary" onClick={retry}>
              Tentar carregar clientes novamente
            </button>
          )}
          <label className="field">
            <span>Mês e ano</span>
            <input
              type="month"
              value={month}
              onChange={(event) => { invalidate(); setMonth(event.target.value); }}
            />
          </label>
          {mode === "receiving" ? (
            <label className="field">
              <span>Valor da hora (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                value={hourlyRate}
                onChange={(event) => { invalidate(); setHourlyRate(event.target.value); }}
                placeholder="Ex.: 100,00"
              />
            </label>
          ) : (
            <>
              <label className="field">
                <span>Técnico</span>
                <select
                  value={technician}
                  onChange={(event) => { invalidate(); setTechnician(event.target.value); }}
                >
                  <option value="">Selecione um técnico</option>
                  {technicians.map(({ code, name }) => (
                    <option key={code} value={code}>{code} — {name}</option>
                  ))}
                </select>
              </label>
              {techniciansLoading && <p className="hint" role="status">Carregando técnicos...</p>}
              <Feedback message={techniciansError} />
              {!techniciansLoading && !techniciansError && technicians.length === 0 && (
                <p className="hint">Nenhum técnico cadastrado.</p>
              )}
              {techniciansError && (
                <button type="button" className="secondary" onClick={retryTechnicians}>
                  Tentar carregar técnicos novamente
                </button>
              )}
            </>
          )}
          <button
            type="submit"
            className="primary"
            disabled={busy || loading || !!clientsError || (mode === "payment" && (techniciansLoading || !!techniciansError))}
          >
            Gerar extrato
          </button>
        </form>
        {busy && <p className="hint" role="status">Gerando extrato...</p>}
        <Feedback message={error} />
        {result?.kind === "blocked" && (
          <Feedback message={`Ainda existem ${result.draftCount} OS(s) abertas`} />
        )}
        {result?.kind === "ready" && (
          <section className="results" aria-labelledby="statement-results">
            <h2 id="statement-results">Extrato gerado</h2>
            {result.lines.length === 0 ? (
              <p>Nenhuma OS encontrada.</p>
            ) : (
              <ul className="statement-list">
                {result.lines.map(({ order, minutes, technicianName }) => (
                  <li className="result-card" key={order.id}>
                    <strong>{order.referenceCode}</strong>
                    <p>Data: {order.date.split("-").reverse().join("/")}</p>
                    {mode === "receiving" && <p>Técnico: {technicianName}</p>}
                    <p>Horas: {formatMinutes(minutes)}</p>
                  </li>
                ))}
              </ul>
            )}
            <p><strong>Total de horas: {formatMinutes(result.totalMinutes)}</strong></p>
            {mode === "receiving" && result.money && (
              <dl className="statement-totals">
                <div><dt>Valor da hora</dt><dd>{result.money.hourlyRate}</dd></div>
                <div><dt>Subtotal</dt><dd>{result.money.subtotal}</dd></div>
                <div><dt>Imposto ({result.money.taxPercentage.replace(".", ",")}%)</dt><dd>{result.money.taxAmount}</dd></div>
                <div><dt>Total para recebimento</dt><dd>{result.money.total}</dd></div>
              </dl>
            )}
            {mode === "receiving" && references && (
              <div className="statement-references">
                <h3>Referências das OSs</h3>
                <p>{references}</p>
                <button type="button" className="secondary" onClick={() => void copyReferences()}>
                  Copiar
                </button>
                {copyFeedback && (
                  <Feedback message={copyFeedback.message} type={copyFeedback.success ? "success" : "error"} />
                )}
              </div>
            )}
          </section>
        )}
      </section>
    </main>
  );
}
