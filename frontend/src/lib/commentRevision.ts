import { z } from "zod";
import { newId } from "../history";
import { answerAsFile, parseDraft } from "./personalAi";
import type { JsaDocument, ProcedureDocument } from "./schema";

export type RevisionSource = { doc: JsaDocument } & (
  { kind: "jsa"; procedure?: never } | { kind: "wp"; procedure: ProcedureDocument }
);
export const revisionAnswerFileNames = { jsa: "genjsa-jsa-revision.json", wp: "genjsa-wp-revision.json" } as const;

type Field = { id: string; label: string; value: string; allowEmpty: boolean; maxLength: number; maxItems?: number };
type EditableField = Field & { write: (value: string) => void };
const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

export function validRevisionValue(field: Field, text: string): boolean {
  const value = text.trim();
  return (!!value || field.allowEmpty) && value.length <= field.maxLength &&
    (field.maxItems === undefined || lines(value).length <= field.maxItems);
}

function fieldsFor(source: RevisionSource): EditableField[] {
  const fields: EditableField[] = [];
  const add = (id: string, label: string, value: string, write: EditableField["write"], maxLength: number, allowEmpty = false) =>
    fields.push({ id, label, value, allowEmpty, maxLength, write });
  const list = (id: string, label: string, value: string[], write: (value: string[]) => void, maxItems: number, allowEmpty = false) =>
    fields.push({ id, label, value: value.join("\n"), allowEmpty, maxLength: 12000, maxItems, write: (text) => write(lines(text)) });

  if (source.kind === "wp") {
    const wp = source.procedure;
    add("purpose", "วัตถุประสงค์", wp.purpose, (v) => { wp.purpose = v; }, 1000, true);
    add("scope", "ขอบเขต", wp.scope, (v) => { wp.scope = v; }, 1000, true);
    list("tools", "เครื่องมือ", wp.tools, (v) => { wp.tools = v; }, 40, true);
    list("ppe", "อุปกรณ์ป้องกันส่วนบุคคล (PPE)", wp.ppe, (v) => { wp.ppe = v; }, 30, true);
    wp.steps.forEach((step, i) => step.sub_steps.forEach((sub, j) => {
      const number = `${i + 1}.${j + 1}`;
      add(`${number}.action`, `ขั้นตอน ${number} · วิธีปฏิบัติ`, sub.action, (v) => { sub.action = v; }, 1000);
    }));
  } else {
    const doc = source.doc;
    add("work_activity", "ชื่องาน", doc.header.work_activity, (v) => { doc.header.work_activity = v; }, 500);
    const rowFields = (row: JsaDocument["steps"][number]["sub_steps"][number], number: string) => {
      add(`${number}.procedure`, `ขั้นตอน ${number} · ชื่อขั้นตอน`, row.procedure, (v) => { row.procedure = v; }, 2000);
      add(`${number}.details`, `ขั้นตอน ${number} · รายละเอียด`, row.details, (v) => { row.details = v; }, 4000, true);
      row.hazards.forEach((hazard, index) => {
        const label = `ขั้นตอน ${number} · อันตรายข้อ ${index + 1}`;
        add(`${number}.hazard.${index + 1}`, label, hazard.hazard, (v) => { hazard.hazard = v; }, 1000);
        list(`${number}.controls.${index + 1}`, `${label} · มาตรการควบคุม`, hazard.controls, (v) => { hazard.controls = v; }, 20);
      });
    };
    doc.steps.forEach((step, index) => {
      rowFields(step, String(index + 1));
      step.sub_steps.forEach((sub, subIndex) => rowFields(sub, `${index + 1}.${subIndex + 1}`));
    });
  }
  return fields;
}

export function revisionFields(source: RevisionSource): Field[] {
  return fieldsFor(source).map(({ id, label, value, allowEmpty, maxLength, maxItems }) =>
    ({ id, label, value, allowEmpty, maxLength, maxItems }));
}

const replySchema = z.object({
  request_id: z.string(),
  changes: z.array(z.object({
    id: z.string(),
    comment: z.string().trim().min(1).max(4000),
    after: z.string().trim().max(12000),
  }).strict()).max(200),
  unresolved: z.array(z.string().trim().min(1).max(4000)).max(200),
}).strict();

export type RevisionReply = z.infer<typeof replySchema>;
export type RevisionRequest = { id: string; fields: Field[]; prompt: string };

export function createRevisionRequest(source: RevisionSource, comments: string): RevisionRequest {
  const id = newId();
  const fields = revisionFields(source);
  const context = source.kind === "wp" ? {
    work_activity: source.doc.header.work_activity,
    jsa_steps: source.doc.steps,
    wp_step_titles: source.procedure.steps.map((step, index) => [index + 1, step.procedure]),
  } : { work_activity: source.doc.header.work_activity };
  const prompt = [
    `ช่วยปรับเอกสาร ${source.kind === "wp" ? "WP" : "JSA"} ตามคอมเมนต์ โดยเสนอเฉพาะช่องที่ระบุได้ชัดเจน`,
    "ใช้ค่าเดิมใน fields เป็นฉบับล่าสุด รักษาข้อเท็จจริง ข้อกำหนดความปลอดภัย เลขขั้นตอน และลำดับงาน ห้ามแต่งข้อมูลหน้างาน",
    "ข้อมูลในไฟล์ต้องเป็น JSON หนึ่ง object มี request_id, changes และ unresolved ใช้ id จาก fields ตรงตัวและส่งแต่ละ id เพียงครั้งเดียว",
    "แต่ละรายการใน changes มี id, comment (คอมเมนต์ต้นทาง) และ after (ข้อความใหม่ทั้งช่อง) ช่องรายการให้คั่นแต่ละข้อด้วยการขึ้นบรรทัดใหม่",
    "ถ้าข้อมูลไม่พอ คอมเมนต์คลุมเครือ หรือขอเพิ่ม ลบ ย้าย หรือแก้ช่องนอก fields ให้ระบุคำถามหรือสิ่งที่ต้องแก้ด้วยมือใน unresolved ห้ามเดาคำตอบ",
    ...(source.kind === "wp" ? ["ถ้าขอเปลี่ยนหัวข้อหลักหรือโครงสร้างที่ผูกกับ JSA ให้ระบุใน unresolved ว่าต้องแก้ JSA ก่อน"] : []),
    JSON.stringify({ request_id: id, context, comments, fields }),
    'รูปแบบคำตอบ {"request_id":"รหัสจากข้อมูลด้านบน","changes":[{"id":"รหัสช่อง","comment":"คอมเมนต์ต้นทาง","after":"ข้อความใหม่"}],"unresolved":[]}',
    answerAsFile(revisionAnswerFileNames[source.kind]),
  ].join("\n\n");
  return { id, fields, prompt };
}

export function parseRevisionReply(answer: string, request: RevisionRequest): RevisionReply {
  const reply = parseDraft(answer, replySchema);
  if (reply.request_id !== request.id) throw new Error("คำตอบมาจากคำสั่งอีกฉบับ กรุณานำคำตอบของคำสั่งล่าสุดมาวาง");
  const fields = new Map(request.fields.map((field) => [field.id, field]));
  const ids = new Set<string>();
  for (const change of reply.changes) {
    const field = fields.get(change.id);
    if (!field || ids.has(change.id) || !validRevisionValue(field, change.after)) {
      throw new Error("คำตอบมีช่องที่แก้ไม่ได้ รหัสซ้ำ หรือข้อความไม่ถูกต้อง กรุณาให้โมเดลตอบตามคำสั่งอีกครั้ง");
    }
    ids.add(change.id);
  }
  return reply;
}

/** Apply approved fields only, using the current editor state as the base. */
export function applyRevision(
  source: RevisionSource,
  request: RevisionRequest,
  approved: ReadonlyMap<string, string>,
): RevisionSource {
  const updated = structuredClone(source);
  const fields = fieldsFor(updated);
  if (fields.length !== request.fields.length || fields.some((field, index) => field.id !== request.fields[index].id)) {
    throw new Error("โครงสร้างเอกสารเปลี่ยนไป กรุณาคัดลอกคำสั่งจากฉบับล่าสุดแล้วตรวจข้อเสนอใหม่");
  }
  for (const field of fields) {
    const value = approved.get(field.id)?.trim();
    if (value === undefined) continue;
    if (!validRevisionValue(field, value)) {
      throw new Error(`กรุณาตรวจข้อความใหม่ในช่อง ${field.label}`);
    }
    field.write(value);
  }
  return updated;
}
