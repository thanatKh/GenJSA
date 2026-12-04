import { FALLBACK_PROCEDURE } from "./pdf/layout";
import type { JsaDocument, ProcedureDocument } from "./schema";
import { formatThaiDate } from "./thaidate";

function referenceDetails(header: JsaDocument["header"]): string {
  return `${header.work_activity.trim()} — ${formatThaiDate(header.analysis_date)}`;
}

export function jsaReference(header: JsaDocument["header"], label = FALLBACK_PROCEDURE.jsaReferenceLabel): string {
  return `${label}: ${referenceDetails(header)}`;
}

/** Keep the linked title current without rewriting authored procedure text. */
export function syncProcedureTitle(
  procedure: ProcedureDocument,
  workActivity: string,
  label = FALLBACK_PROCEDURE.jsaReferenceLabel,
): ProcedureDocument {
  if (!workActivity.trim()) return procedure;
  const header = { ...procedure.header, work_activity: workActivity };
  const priorSuffix = `: ${referenceDetails(procedure.header)}`;
  const referenceIndex = procedure.references.findIndex((reference) =>
    reference.endsWith(priorSuffix) ||
    reference.startsWith(`${label}: `) ||
    reference.startsWith(`${FALLBACK_PROCEDURE.jsaReferenceLabel}: `),
  );
  const reference = procedure.references[referenceIndex];
  const referenceLabel = reference?.endsWith(priorSuffix) ? reference.slice(0, -priorSuffix.length) : label;
  const updated = jsaReference(header, referenceLabel);
  if (workActivity === procedure.header.work_activity && (referenceIndex < 0 || reference === updated)) return procedure;
  const references = referenceIndex < 0
    ? [updated, ...procedure.references]
    : procedure.references.map((value, index) => index === referenceIndex ? updated : value);
  return { ...procedure, header, references };
}
