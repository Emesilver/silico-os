"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ApiError,
  cancelOrder,
  Changes,
  closeOrder,
  Combination,
  findOrder,
  getOrder,
  listOrders,
  saveOrder,
  ServiceOrder,
} from "../lib/api";
import { closingError } from "../lib/closing-validation";
import { saoPauloNow } from "../lib/local-time";
import {
  ClientSelect,
  errorMessage,
  Feedback,
  TimeField,
  timeParts,
  TimeParts,
  timeValue,
  useClients,
  validCode,
  validDate,
} from "./components";
import type { Flow } from "./[flow]/page";

type OrderFlow = Exclude<Flow, "consultar">;
type IntervalFields = { start: TimeParts; end: TimeParts };
const titles: Record<OrderFlow, string> = {
  abrir: "Abrir OS",
  intervalos: "Apontar Intervalo",
  texto: "Texto OS",
  fechar: "Fechar OS",
  cancelar: "Cancelar OS",
};

function PageHeader({
  title,
  description,
  date,
}: {
  title: string;
  description: string;
  date: string;
}) {
  return (
    <header className="workflow-header">
      <Link
        href={validDate(date) ? `/?${new URLSearchParams({ date })}` : "/"}
        className="back-link"
      >
        ← Voltar ao início
      </Link>
      <p className="eyebrow">APONTAMENTO DE SERVIÇO</p>
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  );
}
export function OrderWorkflow({
  flow,
  selection,
}: {
  flow: OrderFlow;
  selection: Combination;
}) {
  const router = useRouter();
  const [date, setDate] = useState(selection.date);
  const [order, setOrder] = useState<ServiceOrder | null>(null);
  const [opening, setOpening] = useState<TimeParts>(timeParts());
  const [closing, setClosing] = useState<TimeParts>(timeParts());
  const [intervals, setIntervals] = useState<IntervalFields[]>([]);
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [riskConfirmed, setRiskConfirmed] = useState(false);
  const [uncertainSend, setUncertainSend] = useState(false);
  const combination = { ...selection, date };
  const valid =
    validCode(selection.technicianCode) &&
    validCode(selection.clientCode) &&
    validDate(date);

  function applyOrder(value: ServiceOrder | null, resetUncertainty = true) {
    setOrder(value);
    setOpening(
      timeParts(
        value ? value.openingTime : flow === "abrir" ? saoPauloNow().time : null
      )
    );
    setClosing(timeParts(value?.closingTime));
    const editableIntervals =
      flow === "intervalos" &&
      (!value ||
        (value.status === "rascunho" &&
          value.notificationState !== "in_progress" &&
          value.notificationState !== "manual_review_required"));
    const savedIntervals = value?.intervals ?? [];
    setIntervals(
      editableIntervals && savedIntervals.length === 0
        ? [{ start: timeParts(saoPauloNow().time), end: timeParts() }]
        : savedIntervals.map((interval) => ({
            start: timeParts(interval.start),
            end: timeParts(
              editableIntervals && interval.start && !interval.end
                ? saoPauloNow().time
                : interval.end
            ),
          }))
    );
    setText(value?.text ?? "");
    setReason("");
    setRiskConfirmed(false);
    if (resetUncertainty) setUncertainSend(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    if (!valid) {
      setLoading(false);
      setOrder(null);
      return () => controller.abort();
    }
    setLoading(true);
    setLoadFailed(false);
    setOrder(null);
    setError("");
    setSuccess("");
    setNeedsRefresh(false);
    findOrder(
      {
        technicianCode: selection.technicianCode,
        clientCode: selection.clientCode,
        date,
      },
      controller.signal
    )
      .then((result) => {
        if (!controller.signal.aborted) applyOrder(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setLoadFailed(true);
          setError(errorMessage(cause));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // The form is initialized only when its selected combination or explicit reload changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selection.technicianCode,
    selection.clientCode,
    date,
    valid,
    reload,
    flow,
  ]);

  const locked =
    order?.notificationState === "in_progress" ||
    order?.notificationState === "manual_review_required";
  const readOnly =
    locked ||
    order?.status === "cancelada" ||
    (flow !== "cancelar" && order?.status === "fechada");
  async function save(changes: Changes) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const saved = await saveOrder(combination, changes);
      if (flow === "abrir" || flow === "intervalos") {
        router.push(`/?${new URLSearchParams({ date })}`);
        return;
      }
      applyOrder(saved, false);
      setSuccess("Apontamento salvo.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  function handleSave() {
    try {
      if (flow === "abrir") void save({ openingTime: timeValue(opening) });
      if (flow === "intervalos")
        void save({
          intervals: intervals.map((item) => ({
            start: timeValue(item.start),
            end: timeValue(item.end),
          })),
        });
      if (flow === "texto") void save({ text });
      if (flow === "fechar") void save({ closingTime: timeValue(closing) });
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  async function refreshOrder(id: string) {
    try {
      const latest = await getOrder(id);
      setOrder(latest);
      setNeedsRefresh(false);
      setRiskConfirmed(false);
    } catch (cause) {
      setNeedsRefresh(true);
      setError(
        `Não foi possível confirmar o estado da OS: ${errorMessage(
          cause
        )}. Recarregue antes de tentar novamente.`
      );
    }
  }
  async function notify() {
    if (!order) {
      setError("Salve a OS antes de continuar.");
      return;
    }
    let value: string | null;
    try {
      value = flow === "fechar" ? timeValue(closing) : reason;
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    if (!value || !value.trim()) {
      setError(
        flow === "fechar"
          ? "Informe a hora de fechamento."
          : "Informe o motivo do cancelamento."
      );
      return;
    }
    if (flow === "fechar") {
      const validation = closingError(order, value);
      if (validation) {
        setError(validation);
        return;
      }
    }
    if (
      (order.notificationState === "result_unknown" || uncertainSend) &&
      !riskConfirmed
    ) {
      setError(
        "Confirme que compreende o risco de envio duplicado antes de tentar novamente."
      );
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const result =
        flow === "fechar"
          ? await closeOrder(order.id, value)
          : await cancelOrder(order.id, value);
      applyOrder(result);
      setSuccess(
        flow === "fechar"
          ? "OS fechada e notificação aceita para envio."
          : "OS cancelada e notificação aceita para envio."
      );
      setNeedsRefresh(false);
    } catch (cause) {
      const message = errorMessage(cause);
      setUncertainSend(
        !(cause instanceof ApiError) ||
          cause.code === "NETWORK_ERROR" ||
          cause.code === "INVALID_RESPONSE" ||
          cause.code === "NOTIFICATION_RESULT_UNKNOWN" ||
          cause.code === "INTERNAL_ERROR"
      );
      setError(
        cause instanceof ApiError &&
          (cause.code === "NETWORK_ERROR" || cause.code === "INVALID_RESPONSE")
          ? `${message} O resultado do envio pode ser desconhecido; uma nova tentativa pode duplicar o e-mail.`
          : message
      );
      setNeedsRefresh(true);
      await refreshOrder(order.id);
    } finally {
      setBusy(false);
    }
  }
  const notificationWarning =
    order?.notificationState === "manual_review_required"
      ? "Esta OS exige revisão administrativa. Não é possível alterá-la ou reenviar até a resolução."
      : order?.notificationState === "in_progress"
      ? "Uma notificação está em andamento. Recarregue o estado antes de tentar novamente."
      : order?.notificationState === "result_unknown" || uncertainSend
      ? "O resultado do envio anterior é desconhecido. Uma nova tentativa pode gerar e-mail duplicado."
      : "";

  return (
    <main className="shell narrow">
      <PageHeader
        title={titles[flow]}
        date={date}
        description="Confira os dados da OS antes de continuar."
      />
      <section className="panel">
        <div className="summary">
          <div>
            <span>Técnico</span>
            <strong>{selection.technicianCode || "—"}</strong>
          </div>
          <div>
            <span>Cliente</span>
            <strong>{selection.clientCode || "—"}</strong>
          </div>
          <div>
            <span>Status</span>
            <strong>
              {order?.status ?? (loading ? "Consultando" : "Nova OS")}
            </strong>
          </div>
          {order && (
            <div>
              <span>Referência</span>
              <strong>{order.referenceCode}</strong>
            </div>
          )}
        </div>
        <label className="field">
          <span>Data da OS</span>
          <input
            type="date"
            value={date}
            disabled={flow !== "cancelar" || busy}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        {!valid && (
          <Feedback message="Volte ao início e informe técnico, cliente e uma data válida." />
        )}
        {loading && valid && <p className="hint">Consultando OS...</p>}
        <Feedback message={error} />
        <Feedback message={success} type="success" />
        <Feedback message={notificationWarning} type="warning" />
        {flow === "abrir" &&
          (order?.status === "rascunho" || order?.status === "fechada") && (
            <Feedback
              message="Já existe uma OS para este técnico e cliente na data informada."
              type="warning"
            />
          )}
        {valid && !loading && loadFailed && (
          <button
            className="secondary"
            type="button"
            onClick={() => setReload((value) => value + 1)}
          >
            Tentar consultar novamente
          </button>
        )}
        {order?.status === "fechada" && flow !== "cancelar" && (
          <Feedback
            message="Uma OS fechada não pode ser editada ou reaberta."
            type="warning"
          />
        )}
        {order?.status === "cancelada" && (
          <Feedback
            message="Esta OS foi cancelada e está disponível apenas para consulta."
            type="warning"
          />
        )}
        {valid && !loading && !loadFailed && !order && flow === "cancelar" && (
          <Feedback
            message="Não existe OS para esta combinação."
            type="warning"
          />
        )}
        {valid && !loading && !loadFailed && flow !== "cancelar" && (
          <div className="form-stack">
            {flow === "abrir" && (
              <TimeField
                label="Hora de abertura"
                value={opening}
                onChange={setOpening}
                disabled={Boolean(readOnly || busy)}
              />
            )}
            {flow === "intervalos" && (
              <>
                <p className="hint">
                  É possível salvar intervalos incompletos e completá-los
                  depois.
                </p>
                {intervals.map((interval, index) => (
                  <div className="interval-card" key={index}>
                    <div className="inline-heading">
                      <h3>Intervalo {index + 1}</h3>
                      <button
                        type="button"
                        className="text-button"
                        disabled={Boolean(readOnly || busy)}
                        onClick={() =>
                          setIntervals(intervals.filter((_, i) => i !== index))
                        }
                      >
                        Remover
                      </button>
                    </div>
                    <TimeField
                      label={`Início do intervalo ${index + 1}`}
                      value={interval.start}
                      disabled={Boolean(readOnly || busy)}
                      onChange={(value) =>
                        setIntervals(
                          intervals.map((item, i) =>
                            i === index ? { ...item, start: value } : item
                          )
                        )
                      }
                    />
                    <TimeField
                      label={`Fim do intervalo ${index + 1}`}
                      value={interval.end}
                      disabled={Boolean(readOnly || busy)}
                      onChange={(value) =>
                        setIntervals(
                          intervals.map((item, i) =>
                            i === index ? { ...item, end: value } : item
                          )
                        )
                      }
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="secondary"
                  disabled={Boolean(readOnly || busy)}
                  onClick={() =>
                    setIntervals([
                      ...intervals,
                      { start: timeParts(saoPauloNow().time), end: timeParts() },
                    ])
                  }
                >
                  + Adicionar intervalo
                </button>
              </>
            )}
            {flow === "texto" && (
              <label className="field">
                <span>Descrição do serviço</span>
                <textarea
                  rows={7}
                  value={text}
                  disabled={Boolean(readOnly || busy)}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="Descreva o trabalho realizado"
                />
              </label>
            )}
            {flow === "fechar" && (
              <TimeField
                label="Hora de fechamento"
                value={closing}
                onChange={setClosing}
                disabled={Boolean(readOnly || busy)}
              />
            )}
            {flow === "fechar" && !order && (
              <p className="hint">
                Salve a hora para criar a OS; complete abertura e texto antes de
                fechá-la.
              </p>
            )}
            <div className="button-row">
              <button
                type="button"
                className="primary"
                disabled={Boolean(readOnly || busy || needsRefresh)}
                onClick={handleSave}
              >
                Salvar
              </button>
              {flow === "fechar" && (
                <button
                  type="button"
                  className="secondary"
                  disabled={Boolean(readOnly || busy || !order || needsRefresh)}
                  onClick={() => void notify()}
                >
                  Fechar OS
                </button>
              )}
            </div>
          </div>
        )}
        {valid && !loading && flow === "cancelar" && order && (
          <div className="form-stack">
            <label className="field">
              <span>Motivo do cancelamento</span>
              <textarea
                rows={4}
                value={reason}
                disabled={Boolean(readOnly || busy)}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="danger"
              disabled={Boolean(readOnly || busy || needsRefresh)}
              onClick={() => void notify()}
            >
              Cancelar OS
            </button>
          </div>
        )}
        {(flow === "fechar" || flow === "cancelar") &&
          (order?.notificationState === "result_unknown" || uncertainSend) &&
          order &&
          !readOnly && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={riskConfirmed}
                onChange={(event) => setRiskConfirmed(event.target.checked)}
              />{" "}
              Entendo que uma nova tentativa pode duplicar o e-mail.
            </label>
          )}
        {(needsRefresh ||
          error ||
          order?.notificationState === "in_progress" ||
          order?.notificationState === "manual_review_required") &&
          order && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setError("");
                setBusy(true);
                void refreshOrder(order.id).finally(() => setBusy(false));
              }}
            >
              Recarregar estado
            </button>
          )}
      </section>
    </main>
  );
}

export function Consultation({ selection }: { selection: Combination }) {
  const [month, setMonth] = useState(
    selection.date && validDate(selection.date)
      ? selection.date.slice(0, 7)
      : ""
  );
  const [technician, setTechnician] = useState(selection.technicianCode.toUpperCase());
  const [client, setClient] = useState(selection.clientCode);
  const [items, setItems] = useState<ServiceOrder[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, string> | null>(null);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { clients, loading, error: clientsError, retry } = useClients();
  useEffect(() => {
    if (!selection.date || !validDate(selection.date))
      setMonth(saoPauloNow().date.slice(0, 7));
  }, [selection.date]);
  async function search(nextCursor?: string) {
    const current = nextCursor
      ? filters
      : {
          year: month.slice(0, 4),
          month: String(Number(month.slice(5, 7))),
          ...(technician ? { technicianCode: technician } : {}),
          ...(client ? { clientCode: client } : {}),
        };
    if (
      !current ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      month.startsWith("0000") ||
      (technician && !validCode(technician))
    ) {
      setError(
        "Informe mês e ano válidos e um código de técnico de até cinco caracteres."
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await listOrders(
        nextCursor ? { ...current, cursor: nextCursor } : current
      );
      setItems((previous) =>
        nextCursor ? [...previous, ...result.items] : result.items
      );
      setCursor(result.nextCursor);
      setFilters(current);
      setSearched(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  function invalidate() {
    setFilters(null);
    setCursor(null);
    setItems([]);
    setSearched(false);
    setError("");
  }
  return (
    <main className="shell narrow">
      <PageHeader
        title="Consultar OSs"
        date={selection.date}
        description="Encontre apontamentos pelo mês e por filtros opcionais."
      />
      <section className="panel">
        <fieldset className="form-stack filters" disabled={busy}>
          <label className="field">
            <span>Mês e ano</span>
            <input
              type="month"
              value={month}
              onChange={(event) => {
                setMonth(event.target.value);
                invalidate();
              }}
            />
          </label>
          <label className="field">
            <span>Código do técnico (opcional)</span>
            <input
              value={technician}
              onChange={(event) => {
                setTechnician(event.target.value.toUpperCase());
                invalidate();
              }}
              autoCapitalize="characters"
            />
          </label>
          <ClientSelect
            label="Cliente (opcional)"
            value={client}
            onChange={(value) => {
              setClient(value);
              invalidate();
            }}
            clients={clients}
          />
          {loading && <p className="hint">Carregando clientes...</p>}
          <Feedback message={clientsError} />
          {clientsError && (
            <button type="button" className="secondary" onClick={retry}>
              Tentar carregar clientes novamente
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void search()}
          >
            Consultar
          </button>
        </fieldset>
        <Feedback message={error} />
        {searched && items.length === 0 && (
          <p className="hint">Nenhuma OS encontrada.</p>
        )}
        {items.length > 0 && (
          <div className="results">
            <h2>Resultados</h2>
            {items.map((item) => (
              <article className="result-card" key={item.id}>
                <div className="inline-heading">
                  <strong>{item.referenceCode}</strong>
                  <span className={`status ${item.status}`}>{item.status}</span>
                </div>
                <p>
                  {item.date} · Técnico {item.technicianCode} · Cliente{" "}
                  {item.clientCode}
                </p>
                <p>Notificação: {item.notificationState}</p>
                <details>
                  <summary>Ver detalhes</summary>
                  <p>
                    Abertura: {item.openingTime ?? "—"} · Fechamento:{" "}
                    {item.closingTime ?? "—"}
                  </p>
                  {item.intervals.map((interval, index) => (
                    <p key={index}>
                      Intervalo {index + 1}: {interval.start ?? "—"} a{" "}
                      {interval.end ?? "—"}
                    </p>
                  ))}
                  <p>Texto: {item.text || "—"}</p>
                  {item.cancellationReason && (
                    <p>Motivo: {item.cancellationReason}</p>
                  )}
                </details>
              </article>
            ))}
          </div>
        )}
        {cursor && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void search(cursor)}
          >
            Carregar mais
          </button>
        )}
      </section>
    </main>
  );
}
