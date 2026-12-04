import { describe, expect, it } from "vitest";
import { hz, jsa, splitJsa, step } from "../test/fixtures";
import { jsaReference, syncProcedureTitle } from "./procedureReference";
import { hazardCount, jsaDocumentSchema, jsaFingerprint, jsaRows, linkedSubSteps, procedureDocumentSchema, procedureIsStale, subStepCount } from "./schema";

describe("jsaRows — the printed numbering", () => {
  it("numbers a heading step, its sub-steps and a plain step", () => {
    const rows = jsaRows(splitJsa());
    expect(rows.map((r) => [r.kind, r.no, r.procedure])).toEqual([
      ["heading", "1", "เตรียมพื้นที่"],
      ["sub", "1.1", "กั้นเขต"],
      ["sub", "1.2", "Check Gas"],
      ["step", "2", "ตัดแยกระบบ"],
    ]);
  });

  it("gives a heading row no hazards, even if the step still carries some", () => {
    const doc = splitJsa();
    doc.steps[0].hazards = [hz("ไม่ควรพิมพ์")];
    expect(jsaRows(doc)[0].hazards).toEqual([]);
  });

  it("prints old numbered titles once without changing a measurement or the saved title", () => {
    const doc = splitJsa();
    doc.steps[0].sub_steps[0].procedure = "1.1 กั้นเขต";
    doc.steps[0].sub_steps[1].procedure = "1.2 bar เป็นค่าที่อ่านได้";
    expect(jsaRows(doc).slice(1, 3).map((r) => [r.no, r.procedure])).toEqual([
      ["1.1", "กั้นเขต"], ["1.2", "1.2 bar เป็นค่าที่อ่านได้"],
    ]);
    expect(doc.steps[0].sub_steps[0].procedure).toBe("1.1 กั้นเขต");
  });

  it("counts hazards across sub-steps, and sub-steps", () => {
    expect(hazardCount(splitJsa())).toBe(4);
    expect(subStepCount(splitJsa())).toBe(2);
  });
});

describe("linkedSubSteps — WP lines tied to the JSA", () => {
  it("locks a WP step whose JSA step has the same number of sub-steps", () => {
    expect(linkedSubSteps(splitJsa(), 0, 2)).toEqual({ titles: ["กั้นเขต", "Check Gas"], locked: true });
  });

  it("leaves a plain JSA step's WP lines free", () => {
    expect(linkedSubSteps(splitJsa(), 1, 3)).toEqual({ titles: [], locked: false });
  });

  it("unlocks when the WP no longer matches (the JSA changed afterwards)", () => {
    expect(linkedSubSteps(splitJsa(), 0, 3).locked).toBe(false);
  });

  it("copes with no JSA at all", () => {
    expect(linkedSubSteps(null, 0, 2)).toEqual({ titles: [], locked: false });
  });
});

describe("older documents", () => {
  it("parse without sub_steps, which default to none", () => {
    const old = {
      header: { work_activity: "ก", supervisor: "ข", analysis_date: "2026-01-01" },
      steps: [{ no: 1, procedure: "ค", details: "", hazards: [hz("ง")] }],
    };
    const doc = jsaDocumentSchema.parse(old);
    expect(doc.steps[0].sub_steps).toEqual([]);
    expect(doc.header.company).toBe("");
  });

  it("keep the fingerprint they had before sub-steps existed, so their WP isn't flagged stale", () => {
    const doc = jsa([step("ตัดแยกระบบ", [hz("น้ำมันรั่ว")])]);
    // The pre-sub-steps formula: header + [procedure, details] per step
    const before = JSON.stringify([doc.header, doc.steps.map((s) => [s.procedure.trim(), s.details.trim()])]);
    expect(jsaFingerprint(doc)).toBe(before);
  });

  it("change the fingerprint when a sub-step is renamed", () => {
    const a = splitJsa();
    const b = splitJsa();
    b.steps[0].sub_steps[1].procedure = "Check Gas ซ้ำ";
    expect(jsaFingerprint(a)).not.toBe(jsaFingerprint(b));
  });

  it("still matches a WP saved with the former project field", () => {
    const doc = splitJsa();
    const [, steps] = JSON.parse(jsaFingerprint(doc));
    const sourceFingerprint = JSON.stringify([{ ...doc.header, project: "" }, steps]);
    const wp = procedureDocumentSchema.parse({ header: doc.header, steps: [], sourceFingerprint });
    expect(procedureIsStale(doc, wp)).toBe(false);
    doc.header.work_activity = "ชื่อกิจกรรมที่แก้ไขแล้ว";
    expect(procedureIsStale(doc, wp)).toBe(false);
    doc.header.supervisor = "ผู้ทดสอบ";
    expect(procedureIsStale(doc, wp)).toBe(true);
  });

  it("updates the reference of a saved WP using its original label and preserves other references", () => {
    const doc = splitJsa();
    const oldLabel = "แบบฟอร์ม JSA ของหน่วยงาน";
    const wp = procedureDocumentSchema.parse({
      header: doc.header,
      references: ["เอกสารประกอบอื่น", jsaReference(doc.header, oldLabel)],
      sourceFingerprint: jsaFingerprint(doc),
      steps: [],
    });
    const header = { ...doc.header, work_activity: "ชื่อกิจกรรมที่แก้ไขแล้ว" };
    const updated = syncProcedureTitle(wp, header.work_activity);
    expect(updated.header).toEqual(header);
    expect(updated.references).toEqual(["เอกสารประกอบอื่น", jsaReference(header, oldLabel)]);
    expect(updated.sourceFingerprint).toBe(wp.sourceFingerprint);
    expect(syncProcedureTitle(updated, header.work_activity)).toBe(updated);
  });
});
