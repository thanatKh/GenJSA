import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy } from "lucide-react";
import { Button, FieldError, Label } from "../../components/ui";
import { applyRevision, createRevisionRequest, parseRevisionReply, revisionFields, validRevisionValue, type RevisionReply, type RevisionRequest, type RevisionSource } from "../../lib/commentRevision";
import { MAX_ANSWER_FILE_BYTES } from "../../lib/personalAi";
import { OutsideAiLinks } from "./OutsideAiLinks";

type Decision = { value: string; before: string };
export type CommentRevisionDraft = {
  comments: string;
  answer: string;
  request?: RevisionRequest;
  reply?: RevisionReply;
  decisions?: Record<string, Decision>;
  edits?: Record<string, string>;
};

const textarea = "w-full min-w-0 rounded-field border border-line bg-surface px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-navy";
const panel = "work-panel grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 p-4 sm:p-5";

export function CommentRevisionScreen({ source, draft, onChange, onBack, onSave }: {
  source: RevisionSource;
  draft: CommentRevisionDraft;
  onChange: (draft: CommentRevisionDraft) => void;
  onBack: () => void;
  onSave: (result: RevisionSource) => Promise<void>;
}) {
  const [copyStatus, setCopyStatus] = useState("");
  const [answerError, setAnswerError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const answerField = useRef<HTMLTextAreaElement>(null);
  const nextReview = useRef<HTMLHeadingElement>(null);
  const readVersion = useRef(0);
  useEffect(() => () => { readVersion.current += 1; }, []);
  const current = new Map(revisionFields(source).map((field) => [field.id, field]));
  const original = new Map(draft.request?.fields.map((field) => [field.id, field]));
  const structureChanged = !!draft.request && (
    current.size !== original.size || [...current.keys()].some((id, index) => id !== draft.request?.fields[index]?.id)
  );
  const documentType = source.kind === "wp" ? "WP" : "JSA";
  const selected = new Map(Object.entries(draft.decisions ?? {})
    .filter(([id, decision]) => current.get(id)?.value === decision.before && decision.value.trim() !== decision.before.trim())
    .map(([id, decision]) => [id, decision.value]));

  const prepare = async (refresh = false) => {
    if (!draft.comments.trim()) return;
    readVersion.current += 1;
    setReading(false);
    const request = !refresh && draft.request ? draft.request : createRevisionRequest(source, draft.comments);
    if (request !== draft.request) {
      onChange({ comments: draft.comments, answer: "", request });
      setAnswerError("");
      setSaveError("");
    }
    try {
      await navigator.clipboard.writeText(request.prompt);
      setCopyStatus("คัดลอกคำสั่งแล้ว");
    } catch {
      setCopyStatus("คัดลอกอัตโนมัติไม่ได้ เปิดดูคำสั่งแล้วคัดลอกข้อความด้วยตนเอง");
    }
  };

  const check = (answer: string) => {
    if (!draft.request) return;
    try {
      const reply = parseRevisionReply(answer, draft.request);
      onChange({ ...draft, answer, reply, decisions: {}, edits: {} });
      setAnswerError("");
      setSaveError("");
      requestAnimationFrame(() => nextReview.current?.focus());
    } catch (caught) {
      onChange({ ...draft, answer, reply: undefined, decisions: undefined, edits: undefined });
      setAnswerError(caught instanceof Error ? caught.message : "อ่านคำตอบไม่ได้");
      answerField.current?.focus();
    }
  };

  const readFile = async (file: File) => {
    const version = ++readVersion.current;
    if (file.size > MAX_ANSWER_FILE_BYTES) {
      setAnswerError("เลือกไฟล์คำตอบขนาดไม่เกิน 2 MB");
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (version === readVersion.current) check(text);
    } catch {
      if (version === readVersion.current) setAnswerError("อ่านไฟล์ไม่ได้ ลองเลือกไฟล์อีกครั้งหรือวางคำตอบเป็นข้อความ");
    } finally {
      if (version === readVersion.current) setReading(false);
    }
  };

  const save = async () => {
    if (!draft.request || !selected.size || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSave(applyRevision(source, draft.request, selected));
    } catch (caught) {
      setSaveError(caught instanceof Error ? caught.message : "บันทึกฉบับแก้ไขไม่ได้ กรุณาลองอีกครั้ง");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mx-auto grid max-w-[70rem] gap-4">
      <header>
        <Button type="button" variant="ghost" size="sm" onClick={onBack} disabled={saving} className="-ms-2 mb-1 min-h-11">
          <ArrowLeft className="size-4" aria-hidden="true" /> กลับไปตรวจทาน {documentType}
        </Button>
        <h1 className="text-2xl font-semibold text-navy sm:text-[1.75rem]">แก้ {documentType} ตามคอมเมนต์</h1>
        <p className="mt-1 break-words text-sm text-muted">{source.doc.header.work_activity}</p>
      </header>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2 lg:items-start">
        <section aria-labelledby="revision-prepare-heading" className={panel}>
          <h2 id="revision-prepare-heading" className="text-lg font-semibold">1. เตรียมคำสั่ง</h2>
          <div>
            <Label htmlFor="revision-comments">คอมเมนต์ที่ได้รับ</Label>
            <textarea id="revision-comments" rows={5} className={textarea} value={draft.comments}
              placeholder="เช่น ข้อ 3.2 ระบุผู้รับผิดชอบให้ชัดเจน"
              onChange={(event) => {
                readVersion.current += 1;
                setReading(false);
                setCopyStatus("");
                setAnswerError("");
                onChange({ comments: event.target.value, answer: draft.answer });
              }} />
            <p className="mt-2 text-sm text-muted">คำสั่งรวมคอมเมนต์และเนื้อหาเอกสาร ตรวจข้อมูลก่อนนำไปวางในโมเดลภายนอก</p>
          </div>
          <div className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" disabled={!draft.comments.trim()} onClick={() => void prepare()}>
                <Copy className="size-4" aria-hidden="true" /> คัดลอกคำสั่ง
              </Button>
              {draft.request ? <Button type="button" variant="ghost" onClick={() => void prepare(true)}>คัดลอกจากฉบับล่าสุด</Button> : null}
            </div>
            <p role="status" className={copyStatus ? "text-sm text-muted" : "sr-only"}>{copyStatus}</p>
          </div>
          <div className="flex flex-wrap gap-2"><OutsideAiLinks /></div>
          {draft.request ? (
            <details className="border-t border-line pt-3">
              <summary className="cursor-pointer text-sm text-navy">ดูคำสั่งที่จะคัดลอก</summary>
              <textarea aria-label="คำสั่งแก้ตามคอมเมนต์" readOnly rows={5} className={`${textarea} mt-2`} value={draft.request.prompt} />
            </details>
          ) : null}
        </section>

        <section aria-labelledby="revision-receive-heading" className={panel}>
          <h2 id="revision-receive-heading" className="text-lg font-semibold">2. นำคำตอบกลับมา</h2>
          <form className="grid min-w-0 gap-4" onSubmit={(event) => { event.preventDefault(); check(draft.answer); }}>
            <div>
              <Label htmlFor="revision-answer">คำตอบจากโมเดล</Label>
              <textarea ref={answerField} id="revision-answer" rows={5} className={textarea} value={draft.answer}
                aria-invalid={!!answerError} aria-describedby={answerError ? "revision-answer-error" : undefined}
                onChange={(event) => {
                  readVersion.current += 1;
                  setReading(false);
                  setAnswerError("");
                  onChange({ ...draft, answer: event.target.value, reply: undefined, decisions: undefined, edits: undefined });
                }} />
              <FieldError id="revision-answer-error">{answerError}</FieldError>
            </div>
            <label className="grid gap-1 text-sm">
              <span>หรือเลือกไฟล์คำตอบ (.json / .txt)</span>
              <input type="file" accept=".json,.txt,application/json,text/plain"
                disabled={!draft.request || reading}
                className="block w-full min-w-0 rounded-field border border-line bg-surface px-3 py-2 file:me-2 file:text-navy"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void readFile(file);
                }} />
            </label>
            <div><Button type="submit" disabled={!draft.request || !draft.answer.trim() || reading}>ตรวจข้อเสนอ</Button></div>
          </form>
        </section>
      </div>

      {draft.reply ? (
        <section aria-labelledby="revision-review-heading" className={panel}>
          <h2 id="revision-review-heading" ref={nextReview} tabIndex={-1} className="text-lg font-semibold">3. เลือกข้อที่จะแก้</h2>
          {structureChanged ? <FieldError>โครงสร้างเอกสารเปลี่ยนไป กรุณาคัดลอกจากฉบับล่าสุดแล้วขอข้อเสนอใหม่</FieldError> : null}
          {draft.reply.unresolved.length ? (
            <div className="rounded-field border border-line bg-raised p-3">
              <h3 className="font-semibold">ข้อที่ต้องตรวจสอบเอง</h3>
              <ul className="mt-1 list-disc space-y-1 ps-5 text-sm">
                {draft.reply.unresolved.map((item, index) => <li key={index} className="break-words">{item}</li>)}
              </ul>
            </div>
          ) : null}
          {draft.reply.changes.length === 0 ? <p className="text-sm text-muted">ไม่มีข้อเสนอให้บันทึก</p> : null}
          {draft.reply.changes.map((change, index) => {
            const field = current.get(change.id);
            const value = draft.edits?.[change.id] ?? change.after;
            const before = field?.value;
            const label = field?.label ?? original.get(change.id)?.label;
            const changedSinceRequest = before !== original.get(change.id)?.value;
            const valueFits = !!field && validRevisionValue(field, value);
            const valid = before !== undefined && value.trim() !== before.trim() && valueFits;
            return (
              <fieldset key={change.id} disabled={structureChanged || saving} className="grid min-w-0 gap-2 rounded-field border border-line p-3">
                <legend className="px-1 text-sm font-semibold">{label}</legend>
                <p className="break-words text-sm text-muted">{change.comment}</p>
                {changedSinceRequest ? <p className="text-sm font-medium text-ink">ช่องนี้เปลี่ยนหลังจากเตรียมคำสั่ง ตรวจข้อความล่าสุดก่อนเลือกรับ</p> : null}
                <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">ข้อความล่าสุด</p>
                    <p className="whitespace-pre-wrap wrap-anywhere rounded-field bg-raised p-2 text-sm">{before || "ยังไม่มีข้อความ"}</p>
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor={`revision-proposal-${index}`}>ข้อความที่เสนอ</Label>
                    <textarea id={`revision-proposal-${index}`} rows={3} className={textarea} value={value} onChange={(event) => {
                      const decisions = { ...draft.decisions };
                      delete decisions[change.id];
                      onChange({ ...draft, decisions, edits: { ...draft.edits, [change.id]: event.target.value } });
                    }} />
                    {!valueFits ? <FieldError>ตรวจว่าข้อความครบและอยู่ในขนาดที่ช่องนี้รองรับ</FieldError> : null}
                  </div>
                </div>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" disabled={!valid} checked={selected.has(change.id)} onChange={(event) => {
                    const decisions = { ...draft.decisions };
                    if (event.target.checked && before !== undefined) decisions[change.id] = { value, before };
                    else delete decisions[change.id];
                    onChange({ ...draft, decisions });
                  }} />
                  รับข้อเสนอนี้
                </label>
              </fieldset>
            );
          })}
          <FieldError>{saveError}</FieldError>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={!selected.size || structureChanged} loading={saving} onClick={() => void save()}>
              บันทึกเป็นฉบับแก้ไข
            </Button>
            <p className="text-sm text-muted">เลือกแล้ว {selected.size} รายการ · เก็บฉบับเดิมไว้ในประวัติ</p>
          </div>
        </section>
      ) : null}
    </section>
  );
}
