import { notFound } from "next/navigation";
import { Consultation, OrderWorkflow } from "../workflow";

const flows = [
  "abrir",
  "intervalos",
  "texto",
  "fechar",
  "cancelar",
  "consultar",
] as const;
export type Flow = (typeof flows)[number];

export default async function FlowPage({
  params,
  searchParams,
}: {
  params: Promise<{ flow: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { flow } = await params;
  if (!flows.some((value) => value === flow)) notFound();
  const query = await searchParams;
  const selection = {
    technicianCode:
      typeof query.technicianCode === "string"
        ? query.technicianCode.toUpperCase()
        : "",
    clientCode: typeof query.clientCode === "string" ? query.clientCode : "",
    date: typeof query.date === "string" ? query.date : "",
  };
  return flow === "consultar" ? (
    <Consultation selection={selection} />
  ) : (
    <OrderWorkflow
      flow={flow as Exclude<Flow, "consultar">}
      selection={selection}
    />
  );
}
