/* Zod schema — mirrors backend/app/models/jsa.py
 * Changes here must be kept in sync with the backend.
 */

import { z } from "zod";

export const hazardSchema = z.object({
  hazard: z.string(),
  controls: z.array(z.string()),
});

/** A JSA sub-step (1.1, 1.2 …): a row of its own with its own hazards. */
export const jsaSubStepSchema = z.object({
  no: z.number(),
  procedure: z.string(),
  details: z.string().default(""),
  hazards: z.array(hazardSchema),
});

export const stepSchema = z.object({
  no: z.number(),
  procedure: z.string(),
  details: z.string().default(""),
  /** Always empty when sub_steps isn't — the step is then a heading row and
   * its hazards live on the sub-steps (the backend enforces this too). */
  hazards: z.array(hazardSchema),
  // Defaulted so documents saved before sub-steps existed still parse
  sub_steps: z.array(jsaSubStepSchema).default([]),
});

export const jsaHeaderSchema = z.object({
  work_activity: z.string(),
  supervisor: z.string(),
  analysis_date: z.string(),
  // Optional — printed as "ผู้วิเคราะห์ <name>" at the end of the PDF, falling
  // back to the supervisor's name when blank.
  // Defaulted so documents saved before this field existed still parse.
  analyst: z.string().default(""),
  // The company that prepared the document when it isn't PTTOR (e.g. a
  // vendor) — printed as an extra header row only when filled in. Defaulted
  // for the same reason as `analyst`.
  company: z.string().default(""),
});

export const jsaDocumentSchema = z.object({
  header: jsaHeaderSchema,
  steps: z.array(stepSchema),
  assumptions: z.array(z.string()).default([]),
});

/* Work procedure (ขั้นตอนปฏิบัติงาน) — mirrors backend/app/models/procedure.py.
 * Generated from a finished JSA, so it inherits that document's header.
 * Every optional field is defaulted so records saved before a field existed
 * still parse (same reasoning as `analyst` above). */

export const subStepSchema = z.object({
  no: z.number(),
  action: z.string(),
});

export const procedureStepSchema = z.object({
  no: z.number(),
  // Copied from the source JSA — the AI never writes this
  procedure: z.string(),
  sub_steps: z.array(subStepSchema).default([]),
});

export const procedureDocumentSchema = z.object({
  // Browser-only provenance, not sent to the generation API.
  sourceFingerprint: z.string().optional(),
  header: jsaHeaderSchema,
  purpose: z.string().default(""),
  scope: z.string().default(""),
  references: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  // อุปกรณ์ป้องกันส่วนบุคคล — defaulted so procedures saved before it parse
  ppe: z.array(z.string()).default([]),
  steps: z.array(procedureStepSchema),
  assumptions: z.array(z.string()).default([]),
});

/** The first-step form — the 3 required fields plus the optional analyst name */
export const inputFormSchema = z.object({
  supervisor: z
    .string()
    .trim()
    .min(1, "กรุณากรอกชื่อหัวหน้างาน")
    .max(200, "ชื่อยาวเกินไป"),
  // Optional in meaning (no min length) but always present in the form state —
  // InputStep seeds it with "" so the input is never uncontrolled
  analyst: z.string().trim().max(200, "ชื่อยาวเกินไป"),
  // Optional, like analyst — see jsaHeaderSchema.company
  company: z.string().trim().max(200, "ชื่อบริษัทยาวเกินไป"),
  // No analysis_date: the first screen doesn't ask for one. App.tsx stamps
  // today's date when the document is created, and it stays editable in the
  // JSA editor's header card (see EditorStep).
  work_description: z
    .string()
    .trim()
    .min(10, "กรุณาระบุรายละเอียดงานอย่างน้อย 10 ตัวอักษร")
    .max(5000, "รายละเอียดยาวเกิน 5,000 ตัวอักษร กรุณาย่อหรือแยกเป็นหลาย JSA"),
});

export type Hazard = z.infer<typeof hazardSchema>;
export type JsaStep = z.infer<typeof stepSchema>;
export type JsaSubStep = z.infer<typeof jsaSubStepSchema>;
export type JsaDocument = z.infer<typeof jsaDocumentSchema>;
export type InputForm = z.infer<typeof inputFormSchema>;
export type SubStep = z.infer<typeof subStepSchema>;
export type ProcedureStep = z.infer<typeof procedureStepSchema>;
export type ProcedureDocument = z.infer<typeof procedureDocumentSchema>;

/** Identifies the JSA step list a procedure was generated from.
 *
 * A procedure mirrors its JSA's steps, so editing those steps afterwards
 * leaves it describing work that no longer matches. Comparing this against the
 * current JSA handles legacy entries. New entries also retain the header and
 * step details used by the generation request (jsaFingerprint below). */
export function stepFingerprint(doc: JsaDocument | ProcedureDocument): string {
  return doc.steps.map((step) => step.procedure.trim()).join("|");
}

export function jsaFingerprint(doc: JsaDocument): string {
  // Sub-steps join the fingerprint only when a step has them, so a procedure
  // drafted before sub-steps existed doesn't suddenly read as out of date
  return JSON.stringify([jsaHeaderSchema.parse(doc.header), doc.steps.map((s) => {
    const own = [s.procedure.trim(), s.details.trim()];
    return s.sub_steps.length ? [...own, s.sub_steps.map((sub) => [sub.procedure.trim(), sub.details.trim()])] : own;
  })]);
}

/** Every row a step prints as, with its number: the step itself when it has
 * no sub-steps, or its heading followed by each sub-step (1.1, 1.2 …). The
 * one place that numbering rule lives, for the PDF, Word and the counts. */
export type JsaRow = {
  /** "step": a plain step · "heading": a step with sub-steps (no hazards) · "sub": one of its sub-steps */
  kind: "step" | "heading" | "sub";
  /** As printed: "2" or "2.1" */
  no: string;
  procedure: string;
  details: string;
  hazards: Hazard[];
};

/** Some AI answers repeat the structural step number in the title. Match
 * only that step's own number, and keep a decimal with an engineering unit. */
export function jsaStepTitle(title: string, number: string): string {
  const match = /^(\d+(?:\.\d+)?)([.):])?[^\S\r\n]+(\S[\s\S]*)$/u.exec(title.trimStart());
  if (!match) return title;
  const [, prefix, punctuation, text] = match;
  if (prefix !== number || (!punctuation && !number.includes("."))) return title;
  if (!punctuation && /^(?:mm|cm|m|km|in|ft|kg|g|t|l|ml|bar|psi|kpa|mpa|rpm|v|a|kw|°c|%|มม\.|ซม\.|เมตร|นิ้ว|ฟุต|กก\.|บาร์)(?=$|[^\p{L}\p{N}])/iu.test(text)) return title;
  return text;
}

export function jsaRows(doc: JsaDocument): JsaRow[] {
  return doc.steps.flatMap((step, i): JsaRow[] => {
    const no = `${i + 1}`;
    const procedure = jsaStepTitle(step.procedure, no);
    const { details } = step;
    if (!step.sub_steps.length) return [{ kind: "step", no, procedure, details, hazards: step.hazards }];
    return [
      { kind: "heading", no, procedure, details, hazards: [] },
      ...step.sub_steps.map((sub, j): JsaRow => {
        const subNo = `${no}.${j + 1}`;
        return { kind: "sub", no: subNo, procedure: jsaStepTitle(sub.procedure, subNo), details: sub.details, hazards: sub.hazards };
      }),
    ];
  });
}

/** How a WP step's sub-steps tie to its JSA step's: the JSA sub-step titles
 * to show over each WP line, and whether the list is locked to them (the JSA
 * step has sub-steps and the WP has exactly one line per sub-step, as drafting
 * makes it). A WP that no longer matches — the JSA changed afterwards — is
 * left unlocked; the stale-procedure warning covers that case. */
export function linkedSubSteps(jsa: JsaDocument | null | undefined, stepIndex: number, wpCount: number) {
  const subs = jsa?.steps[stepIndex]?.sub_steps ?? [];
  return { titles: subs.map((sub) => sub.procedure), locked: subs.length > 0 && subs.length === wpCount };
}

/** Sub-steps across a JSA */
export function subStepCount(doc: JsaDocument): number {
  return doc.steps.reduce((total, step) => total + step.sub_steps.length, 0);
}

/** Total hazards in a JSA, counting sub-steps' */
export function hazardCount(doc: JsaDocument): number {
  return jsaRows(doc).reduce((total, row) => total + row.hazards.length, 0);
}

export function procedureIsStale(jsa: JsaDocument, procedure: ProcedureDocument): boolean {
  if (procedure.sourceFingerprint) {
    const current = jsaFingerprint(jsa);
    if (procedure.sourceFingerprint === current) return false;
    try {
      const saved: unknown = JSON.parse(procedure.sourceFingerprint);
      if (!Array.isArray(saved) || saved.length !== 2) return true;
      // Backups may predate the removal of the project field from JSA headers.
      const header = jsaHeaderSchema.safeParse(saved[0]);
      // The WP title and its linked reference follow the current JSA.
      return !header.success ||
        JSON.stringify([{ ...header.data, work_activity: jsa.header.work_activity }, saved[1]]) !== current;
    } catch {
      return true;
    }
  }
  // Old entries have no source details snapshot. Do not imply we verified it.
  return stepFingerprint(jsa) !== stepFingerprint(procedure) || jsa.steps.some((s) => s.details.trim());
}
