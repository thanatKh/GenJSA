import { BackupControls } from "./features/jsa-input/BackupControls";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageHeading } from "./usePageHeading";
import { AnimatePresence, motion } from "motion/react";

import { AppBar } from "./components/AppBar";
import type { SaveState } from "./components/SaveStatus";
import { Stepper } from "./components/Stepper";
import { ExternalLink, Sparkles } from "lucide-react";
import { Alert, Button, ChoiceDialog, ConfirmDialog, Toaster } from "./components/ui";
import { loadCloudflareAnalytics } from "./lib/analytics";
import { EditorStep } from "./features/jsa-editor/EditorStep";
import { GeneratingPanel } from "./features/jsa-input/GeneratingPanel";
import { PROCEDURE_STAGES } from "./features/jsa-input/generatingStages";
import { HistoryList } from "./features/jsa-input/HistoryList";
import { InputStep } from "./features/jsa-input/InputStep";
import { AdvancedDraftScreen } from "./features/jsa-input/AdvancedDraftScreen";
import { CommentRevisionScreen, type CommentRevisionDraft } from "./features/jsa-input/CommentRevisionScreen";
import { PdfStep } from "./features/pdf-view/PdfStep";
import { ProcedureEditorStep } from "./features/procedure/ProcedureEditorStep";
import { ProcedurePdfStep } from "./features/procedure/ProcedurePdfStep";
import { usePhotos } from "./features/procedure/usePhotos";
import { useCompanyLogo } from "./features/company/useCompanyLogo";
import * as historyStore from "./history";
import type { HistoryEntry } from "./history";
import {
  ApiError,
  CancelledError,
  fetchPublicConfig,
  generateJsa,
  generateProcedure,
  type PublicConfig,
} from "./lib/api";
import { type CompanyLogo } from "./lib/companyLogo";
import { photoKey } from "./lib/pdf/layout";
import { parsePersonalProcedure, procedureSourceText } from "./lib/personalAi";
import { syncProcedureTitle } from "./lib/procedureReference";
import {
  procedureIsStale,
  type InputForm,
  type JsaDocument,
  type ProcedureDocument,
} from "./lib/schema";
import { fadeSwap, screenFade } from "./lib/motion";
import { todayIso } from "./lib/thaidate";
import { useStageHistory } from "./useStageHistory";
import {
  clearAllDrafts,
  currentHistoryId,
  docDraft,
  historyRevisionDraft,
  jsaSourceDraft,
  modeDraft,
  procedureDraft,
  type Mode,
} from "./store";

const PROCEDURE_STEPS = ["กรอกข้อมูล", "ตรวจทาน JSA", "ขั้นตอนปฏิบัติงาน", "เอกสาร PDF"] as const;
/** JSA + Procedure's stages, by stepper index */
const PROCEDURE_TRACK = [0, 1, 3, 4] as const;

// How long to wait after the last edit before rewriting the history entry.
// The editor changes `doc` on every keystroke; localStorage writes serialize
// the whole list, so they don't belong on that path.
const HISTORY_SAVE_DEBOUNCE_MS = 800;

// A blank starting point for users who skip the AI draft and fill the JSA
// in by hand — one empty step with one empty hazard, matching the shape
// EditorStep's own "เพิ่มขั้นตอน"/"เพิ่มอันตราย" actions add.
function buildBlankDocument(
  values: Pick<InputForm, "supervisor" | "analyst" | "company">,
): JsaDocument {
  return {
    header: { work_activity: "", analysis_date: todayIso(), ...values },
    steps: [{ no: 1, procedure: "", details: "", hazards: [{ hazard: "", controls: [""] }], sub_steps: [] }],
    assumptions: [],
  };
}

// Single Mode runs one of two tracks, picked by the first screen's switch:
// JSA (0 -> 1 -> 2: the JSA's PDF) or JSA + Procedure (0 -> 1 -> 3 -> 4: the
// procedure is drafted from the JSA once it has been reviewed, and 4 delivers
// both documents). Stage 2 is the JSA track's last page only; its procedure
// card moves a job onto the other track.
type Stage = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** What <main> actually renders, computed once from (stage, doc, procedure,
 * busy, procedureBusy) instead of re-derived at each of 7 separate JSX
 * "stage === N && doc && ..." conditions.
 *
 * Before this existed, the rule "what does stage 2 show" was written out
 * twice (once for `procedureBusy`, once for `!procedureBusy`) and had to be
 * kept in sync by hand with the three useEffect guards below that patch up
 * invalid (stage, doc, procedure) combinations after the fact — nearly every
 * commit that's touched this file's render section (procedure flow, photo
 * feature, stepper branch) had to update both places and cross-check they
 * still agreed. Computing `view` once here doesn't change what CAN happen —
 * the guard effects and state setters are untouched — it only gives the
 * render decision one owner instead of several copies that could drift.
 *
 * Deliberately not a reducer/discriminated-union replacement of stage/doc/
 * procedure themselves — that's a bigger, riskier change to the state shape
 * and handler call sites. This only centralizes what's rendered, computed
 * fresh every render so it can never itself go stale.
 */
type View =
  | { kind: "input" }
  | { kind: "advancedInput" }
  | { kind: "advancedProcedure"; doc: JsaDocument }
  | { kind: "revisionJsa"; doc: JsaDocument }
  | { kind: "revisionWp"; doc: JsaDocument; procedure: ProcedureDocument }
  | { kind: "editing"; doc: JsaDocument }
  | { kind: "procedureGenerating"; doc: JsaDocument; heading: string }
  | { kind: "pdf"; doc: JsaDocument }
  | { kind: "procedureEditing"; doc: JsaDocument; procedure: ProcedureDocument }
  | { kind: "procedurePdf"; doc: JsaDocument; procedure: ProcedureDocument };

function computeView(
  stage: Stage,
  doc: JsaDocument | null,
  procedure: ProcedureDocument | null,
  procedureBusy: boolean,
): View | null {
  if (stage === 0) return { kind: "input" };
  if (stage === 5) return { kind: "advancedInput" };
  if (stage === 6) return doc && !procedure ? { kind: "advancedProcedure", doc } : null;
  if (stage === 7) return doc ? { kind: "revisionJsa", doc } : null;
  if (stage === 8) return doc && procedure ? { kind: "revisionWp", doc, procedure } : null;
  if (stage === 1) {
    if (!doc) return null;
    // JSA + Procedure's first draft, started by the editor's ถัดไป
    return procedureBusy
      ? { kind: "procedureGenerating", doc, heading: "กำลังสร้างขั้นตอนปฏิบัติงาน" }
      : { kind: "editing", doc };
  }
  if (stage === 2) {
    if (!doc) return null;
    return procedureBusy
      ? { kind: "procedureGenerating", doc, heading: "กำลังสร้างขั้นตอนปฏิบัติงาน" }
      : { kind: "pdf", doc };
  }
  if (stage === 3) {
    if (!doc || !procedure) return null;
    return procedureBusy
      ? { kind: "procedureGenerating", doc, heading: "กำลังสร้างขั้นตอนปฏิบัติงานใหม่" }
      : { kind: "procedureEditing", doc, procedure };
  }
  // stage === 4
  return doc && procedure ? { kind: "procedurePdf", doc, procedure } : null;
}

export default function App() {
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [, refreshCounts] = useState(0);
  useEffect(() => {
    const refresh = () => setLibraryVersion((v) => v + 1);
    const count = () => refreshCounts((v) => v + 1);
    window.addEventListener("genjsa-library-changed", refresh);
    window.addEventListener("genjsa-library-count", count);
    return () => {
      window.removeEventListener("genjsa-library-changed", refresh);
      window.removeEventListener("genjsa-library-count", count);
    };
  }, []);
  const [stage, setStage] = useState<Stage>(0);
  const [revision, setRevision] = useState<{ key: string; draft: CommentRevisionDraft } | null>(null);
  const scrollScope = useRef(0);
  const [doc, setDoc] = useState<JsaDocument | null>(() => docDraft.load());
  const [storedProcedure, setProcedure] = useState<ProcedureDocument | null>(() =>
    procedureDraft.load(),
  );
  const [busy, setBusy] = useState(false);
  const [procedureBusy, setProcedureBusy] = useState(false);
  const [procedureError, setProcedureError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [appName, setAppName] = useState("GenJSA");
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const workActivity = doc?.header.work_activity;
  const referenceLabel = config?.procedure?.jsaReferenceLabel;
  const procedure = useMemo(() => storedProcedure && workActivity !== undefined
    ? syncProcedureTitle(storedProcedure, workActivity, referenceLabel)
    : storedProcedure, [storedProcedure, workActivity, referenceLabel]);
  useEffect(() => {
    if (procedure) procedureDraft.save(procedure);
  }, [procedure]);
  // Ref, not state: only ever read from an event handler (cancelGenerate),
  // never rendered — a state setter here would just cause an extra re-render
  // every generate call for no visual purpose
  const generateController = useRef<AbortController | null>(null);
  // Same reasoning, separate controller: generateProcedureFrom runs from two
  // different stages (2: first draft, from the PDF page or a history row;
  // 3: regenerate) and is never in flight
  // at the same time as handleGenerate's own controller above, but keeping
  // them separate avoids one cancel button ever accidentally reaching into
  // the other flow's request.
  const procedureController = useRef<AbortController | null>(null);
  // Which historyStore.ts entry the current document belongs to, so edits update
  // that row instead of piling up duplicates
  const [historyId, setHistoryId] = useState<string | null>(() =>
    currentHistoryId.load(),
  );
  const [initialHistoryRevision] = useState(historyRevisionDraft.load);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [copyingConflict, setCopyingConflict] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [confirmLeaveUnsaved, setConfirmLeaveUnsaved] = useState(false);
  const activeHistory = useRef<{ id: string; revision: string | null | undefined } | null>(
    historyId ? { id: historyId, revision: initialHistoryRevision?.id === historyId ? initialHistoryRevision.revision : undefined } : null,
  );
  const selectHistory = (id: string, revision: string | null) => {
    activeHistory.current = { id, revision };
    historyRevisionDraft.save(id, revision);
    currentHistoryId.save(id);
    setHistoryId(id);
    setSaveState("idle");
    setCopyError("");
  };
  // Owns the photos map AND keeping it synced with lib/photoStore.ts
  // (IndexedDB) — see usePhotos.ts's own header for why this used to be 4
  // separate hand-synced call sites in this file. Re-keys to whatever job
  // `historyId` currently points at; the hook's own effect handles loading
  // that job's persisted photos (covers both a refresh mid-review and
  // opening a history entry). Also given the procedure, so photos saved
  // before they moved to sub-steps can be placed on the right sub-step.
  const {
    photos,
    setPhoto: updatePhoto,
    replaceStepPhotos,
    pruneToLiveKeys,
    quarantine,
  } = usePhotos(historyId, procedure);
  // The open document's company logo — browser-only, like photos. See
  // useCompanyLogo.ts for why a new job gets its logo via setLogoFor.
  const {
    logo: companyLogo,
    setLogo: setCompanyLogo,
    setLogoFor: setCompanyLogoFor,
  } = useCompanyLogo(historyId);

  // ---- Document type ------------------------------------------------------
  // Which tab the first screen is on. Remembered for the tab's session, so a
  // refresh doesn't drop someone back onto the other mode.
  const [mode, setModeState] = useState<Mode>(() => modeDraft.load());
  const setMode = (next: Mode) => {
    setModeState(next);
    modeDraft.save(next);
  };
  useEffect(() => {
    if (doc) setStage(1);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Guard against a blank screen: if the draft disappears (cleared elsewhere), never stay stuck on step 2/3
  useEffect(() => {
    if (stage >= 1 && stage <= 4 && !doc) {
      activeHistory.current = null;
      setHistoryId(null);
      clearAllDrafts();
      setStage(0);
    }
  }, [stage, doc]);

  // The procedure pages need a procedure. Falling back to the JSA editor
  // rather than 0 on purpose: losing the procedure says nothing about the JSA,
  // which is still perfectly usable — and its ถัดไป drafts a new one.
  useEffect(() => {
    if ((stage === 3 || stage === 4) && !procedure) setStage(1);
  }, [stage, procedure]);

  // Keep the history entry in step with the document being edited. The
  // save states feed the editors' "บันทึกแล้ว" indicator (SaveStatus.tsx).
  const worthKeeping = !!doc && (historyId && activeHistory.current?.revision != null ||
    !!doc.header.work_activity.trim() || doc.steps.some((step) => step.procedure.trim()));

  const persistHistory = useCallback(async (): Promise<SaveState> => {
    const selected = activeHistory.current;
    if (!selected || !doc || !worthKeeping) return "idle";
    try {
      return await historyStore.withHistoryLock(() => {
        if (activeHistory.current !== selected) return "idle";
        const result = historyStore.saveJob(selected.id, doc, procedure, selected.revision);
        if (result.state === "saved") {
          selected.revision = result.revision;
          historyRevisionDraft.save(selected.id, result.revision);
        }
        return result.state;
      });
    } catch {
      return "failed";
    }
  }, [doc, procedure, worthKeeping]);

  useEffect(() => {
    if (!worthKeeping) { setSaveState("idle"); return; }
    setSaveState((state) => state === "conflict" ? state : "saving");
    let current = true;
    const timer = setTimeout(() => {
      void persistHistory().then((state) => { if (current) setSaveState(state); });
    }, HISTORY_SAVE_DEBOUNCE_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [historyId, persistHistory, worthKeeping]);

  const saveConflictCopy = async () => {
    const selected = activeHistory.current;
    if (!selected || !doc || copyingConflict) return;
    setCopyingConflict(true);
    setCopyError("");
    try {
      const { duplicateJob } = await import("./lib/backup");
      const copy = await duplicateJob({ id: selected.id, savedAt: Date.now(), doc, ...(procedure ? { procedure } : {}) }, true);
      if (activeHistory.current === selected) {
        selectHistory(copy.id, historyStore.entryRevision(copy));
        setSaveState("saved");
      }
    } catch (caught) {
      if (activeHistory.current === selected) setCopyError(caught instanceof Error ? caught.message : "บันทึกสำเนาไม่ได้ กรุณาลองอีกครั้ง");
    } finally {
      setCopyingConflict(false);
    }
  };

  useEffect(() => {
    // One config powers both the app name display and PDF drawing (layout values from config/pdf.yaml)
    void fetchPublicConfig().then((loaded) => {
      if (!loaded) return;
      setConfig(loaded);
      setAppName(loaded.appName);
      loadCloudflareAnalytics(loaded.analytics?.cloudflareToken);
    });
  }, []);

  const startHistoryEntry = (): string => {
    const id = historyStore.newId();
    selectHistory(id, null);
    return id;
  };

  /** Drop the procedure from screen and draft storage. The copy already in
   * history stays: it belongs to whatever entry it was generated for — and
   * so do its photos. Every caller also moves to another historyId (or
   * none), which is what clears photos from the screen; see usePhotos.ts. */
  const discardProcedure = () => {
    setProcedure(null);
    setProcedureError(null);
    procedureDraft.clear();
  };

  const openNewDraft = (draft: JsaDocument, logo: CompanyLogo | null, source: "builtin" | "outside" = "builtin") => {
    scrollScope.current += 1;
    jsaSourceDraft.save(source);
    setDoc(draft);
    docDraft.save(draft);
    discardProcedure();
    setError(null);
    setCompanyLogoFor(startHistoryEntry(), logo);
    setStage(1);
  };

  const handleGenerate = async (values: InputForm, logo: CompanyLogo | null) => {
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    generateController.current = controller;
    try {
      // The date is today, stamped at the moment of creating — the first
      // screen no longer asks for it (a saved draft used to carry yesterday's
      // date into today's JSA); it stays editable in the JSA editor.
      const generated = await generateJsa(
        { ...values, analysis_date: todayIso() },
        { signal: controller.signal },
      );
      if (controller.signal.aborted || generateController.current !== controller) return;
      openNewDraft(generated, logo);
    } catch (caught) {
      // Cancelled by the user (see cancelGenerate) — not a failure, so no
      // error banner; just fall through to the form as if nothing happened.
      // Form data is otherwise left untouched on a real error too — never
      // clear anything just because the request failed. Nothing to roll back
      // on a cancel: nothing above is set until generateJsa resolves.
      if (!(caught instanceof CancelledError)) {
        setError(
          caught instanceof ApiError
            ? caught.message
            : "เกิดข้อผิดพลาดที่ไม่คาดคิด กรุณาลองอีกครั้ง",
        );
      }
    } finally {
      if (generateController.current === controller) {
        setBusy(false);
        generateController.current = null;
      }
    }
  };

  // "ยกเลิก" during GeneratingPanel — aborts the in-flight fetch so the
  // wait actually stops, rather than just hiding it while the request (and
  // its eventual setDoc/setStage) keeps running in the background
  const cancelGenerate = () => generateController.current?.abort();

  const handleSkipToManual = (
    values: Pick<InputForm, "supervisor" | "analyst" | "company">,
    logo: CompanyLogo | null,
  ) => {
    openNewDraft(buildBlankDocument(values), logo);
  };

  /** Restore both documents from a history entry. `to` is where to land —
   * the two callers differ only in that. */
  const openHistoryEntry = (entry: HistoryEntry, to: Stage) => {
    scrollScope.current += 1;
    // History doesn't record which AI drafted a JSA; the WP dialog then just
    // suggests the built-in one
    jsaSourceDraft.save("builtin");
    setDoc(entry.doc);
    // Required, not belt-and-braces: without it the blank-screen guard above
    // can bounce straight back to step 1
    docDraft.save(entry.doc);
    // Bring back the procedure too when this entry has one, so reopening
    // yesterday's job restores both documents rather than silently half of it
    if (entry.procedure) {
      setProcedure(entry.procedure);
    } else {
      discardProcedure();
    }
    selectHistory(entry.id, historyStore.entryRevision(entry));
    setError(null);
    // A job with a procedure is a JSA + Procedure job, whichever option the
    // switch was on (see the track note on Stage)
    setMode(entry.procedure ? "procedure" : "jsa");
    setStage(to);
  };

  const handleOpenHistory = (entry: HistoryEntry) => openHistoryEntry(entry, 1);

  /** Straight to the procedure editor, for the "+ ขั้นตอนปฏิบัติงาน" badge.
   * Safe even if the procedure fails to restore: the guard above bounces
   * stage 3 back to the JSA editor rather than leaving a blank screen. */
  const handleOpenHistoryProcedure = (entry: HistoryEntry) =>
    openHistoryEntry(entry, 3);

  const resetToStart = () => {
    clearScrollPositions();
    generateController.current?.abort();
    procedureController.current?.abort();
    generateController.current = null;
    procedureController.current = null;
    setBusy(false);
    setProcedureBusy(false);
    activeHistory.current = null;
    setCopyError("");
    setDoc(null);
    discardProcedure();
    setError(null);
    setHistoryId(null);
    // Drafts only — past work in historyStore.ts deliberately survives "เริ่มใหม่"
    clearAllDrafts();
    setStage(0);
    if (stage === 0) window.scrollTo({ top: 0, behavior: "instant" });
  };

  const startOver = async () => {
    const selected = activeHistory.current;
    if (!worthKeeping) { resetToStart(); return; }
    const state = await persistHistory();
    if (activeHistory.current !== selected) return;
    setSaveState(state);
    if (state === "saved") resetToStart();
    else setConfirmLeaveUnsaved(true);
  };

  /** On to the procedure from the current JSA: the JSA editor's ถัดไป on
   * the JSA + Procedure track, and the JSA PDF page's procedure card.
   *
   * An existing procedure is reopened rather than spending another AI call
   * (the editor warns if the JSA's steps have changed since); `force` is the
   * procedure editor's "regenerate" path, which has already confirmed that
   * the user's edits are being discarded. */
  const handleCreateProcedure = ({ force = false } = {}) => {
    if (!doc) return;
    if (procedure && !force) {
      setMode("procedure");
      goto(3);
      return;
    }
    // The procedure editor's "ร่างใหม่" has already been confirmed and redrafts
    // with the built-in AI; a first draft asks which AI to use
    if (force) void generateProcedureFrom(doc);
    else setWpChoiceFor(doc);
  };

  /* A first WP draft asks which AI writes it (ChoiceDialog below): the
   * built-in one drafts it now, an outside one opens ใช้โมเดลภายนอก for the
   * WP. Asked rather than assumed — before this, ถัดไป always used the
   * built-in AI, even for a JSA the user had drafted with an outside one. */
  const [wpChoiceFor, setWpChoiceFor] = useState<JsaDocument | null>(null);
  const chooseWpAi = (ai: "builtin" | "outside") => {
    const source = wpChoiceFor;
    setWpChoiceFor(null);
    if (!source) return;
    setMode("procedure");
    if (ai === "builtin") void generateProcedureFrom(source);
    else goto(6);
  };

  /** "สร้างขั้นตอนปฏิบัติงาน" on a history row with no procedure yet: open
   * that job on its JSA editor and start drafting straight away — the same
   * place JSA + Procedure drafts from, so a cancel or a failed draft leaves
   * the user on the job's JSA, with the error and ถัดไป to try again.
   *
   * Passes entry.doc rather than relying on `doc`: openHistoryEntry's state
   * updates haven't rendered yet when this runs. */
  const handleCreateHistoryProcedure = (entry: HistoryEntry) => {
    openHistoryEntry(entry, 1);
    setMode("procedure");
    setWpChoiceFor(entry.doc);
  };

  const generateProcedureFrom = async (source: JsaDocument) => {
    setProcedureBusy(true);
    setProcedureError(null);
    const controller = new AbortController();
    procedureController.current = controller;
    try {
      const generated = await generateProcedure(source, { signal: controller.signal });
      if (controller.signal.aborted || procedureController.current !== controller) return;
      if (procedure) await quarantine();
      if (controller.signal.aborted || procedureController.current !== controller) return;
      setProcedure(generated);
      // Photos survive a regenerate — they're the user's own work, not the
      // AI's. Drop only the ones whose sub-step number is gone from the new
      // draft, so repeated redrafts in one session can't accumulate
      // unreachable images (both the in-memory map and the persisted copy —
      // see usePhotos.ts).
      pruneToLiveKeys(
        generated.steps.flatMap((step) => [
          photoKey(step.no, 0), // the step's own heading photo
          ...step.sub_steps.map((sub) => photoKey(step.no, sub.no)),
        ]),
      );
      // Having a procedure puts the job on the JSA + Procedure track — also
      // how the JSA PDF page's card moves a JSA-only job onto it
      setMode("procedure");
      goto(3);
    } catch (caught) {
      // Cancelled via ยกเลิก on the busy panel — not a failure, so no error
      // banner. Unlike handleGenerate's combined flow, there is nothing to
      // roll back here: this function never touches `procedure` until the
      // request actually succeeds (see setProcedure above), so a cancel
      // during a first-time draft leaves the caller back on PdfStep exactly
      // as it was, and a cancel during a regenerate leaves the existing
      // procedure on screen untouched.
      if (caught instanceof CancelledError) return;
      if (caught instanceof ApiError && caught.code === "ai_bad_response") {
        setProcedureError(procedure
          ? "ร่างขั้นตอนปฏิบัติงานใหม่ไม่สำเร็จ ร่างเดิมยังอยู่ ลองกด “ร่างใหม่” อีกครั้ง"
          : "ร่างขั้นตอนปฏิบัติงานไม่สำเร็จ ข้อมูล JSA ยังอยู่ กดปุ่มด้านล่างเพื่อลองอีกครั้งหรือเลือกใช้โมเดลภายนอก");
      } else {
        setProcedureError(
          caught instanceof ApiError
            ? caught.message
            : "สร้างขั้นตอนปฏิบัติงานไม่สำเร็จ กรุณาลองอีกครั้ง",
        );
      }
    } finally {
      if (procedureController.current === controller) {
        setProcedureBusy(false);
        procedureController.current = null;
      }
    }
  };

  // "ยกเลิก" on the busy panel shown for every generateProcedureFrom path
  // (first draft at stage 1 or 2, regenerate at stage 3) — aborts the
  // in-flight fetch so the wait actually stops, same reasoning as
  // cancelGenerate above.
  const cancelCreateProcedure = () => procedureController.current?.abort();

  const updateProcedure = (next: ProcedureDocument) => {
    setProcedure(next);
  };

  // The procedure mirrors the JSA's step list, so edits to those steps leave
  // it describing work that no longer matches — warn rather than silently
  // resync, which would throw away the user's own edits to the procedure
  const procedureStale =
    !!doc && !!procedure && procedureIsStale(doc, procedure);

  // null here means "stage doesn't match what's actually in state" — e.g. a
  // fresh mount on stage 1 before the very first effect below has run, or a
  // frame between setDoc(null) and the guard effect reacting to it. Never
  // rendered as an error: the effects below always resolve it to a real
  // stage on the next render, so <main> just renders nothing that one frame,
  // the same "briefly blank, never wrong" behavior the old JSX had by
  // falling through every condition.
  const view = computeView(stage, doc, procedure, procedureBusy);
  const hasView = view !== null;
  useEffect(() => {
    if (stage >= 6 && !hasView) setStage(doc ? 1 : 0);
  }, [stage, hasView, doc]);
  const withProcedure = mode === "procedure";

  const hasSavedItems = view?.kind === "input" && historyStore.list().length > 0;
  const showHistory = hasSavedItems && !busy;
  const mainRef = useRef<HTMLElement>(null);
  const screen = !view ? null : view.kind === "input" ? (busy ? "inputLoading" : "input") :
    view.kind === "advancedInput" ? "advancedInput" : `${scrollScope.current}:${stage}:${view.kind}`;
  const { rememberScroll, clearScrollPositions } = usePageHeading(mainRef, appName, screen);
  // Browser Back/Forward (and the phone's Back gesture) follow the screens.
  const goto = useStageHistory(stage, setStage, rememberScroll);
  const revisionKey = `${historyId}:${stage}`;
  const revisionDraft = revision?.key === revisionKey ? revision.draft : { comments: "", answer: "" };

  return (
    <div className="min-h-dvh flex flex-col bg-workspace">
      <AppBar
        appName={appName}
        documentMeta={config?.document}
        department={config?.company.department}
        developer={config?.about?.developer}
        contactEmail={config?.about?.contactEmail}
        visitStats={!!config?.analytics?.cloudflareToken}
        onHome={stage >= 5 ? () => goto(0) : startOver}
      />

      {/* max-w-[var(--page-max-w)] — shared with AppBar.tsx's title-bar row
          so the two always share the same left/right edges (see tokens.css).
          It's wider than the 60rem every other stage needs only so stage 0
          has room for the form's own 45rem plus a real side column for
          history on desktop; EditorStep/PdfStep pin themselves back to
          their previous, narrower widths below so they're unaffected. */}
      <main ref={mainRef} className="mx-auto w-full max-w-[var(--page-max-w)] flex-1 px-4 py-4 sm:py-6">
        {(saveState === "conflict" || saveState === "failed") && doc && (
          <div className="mb-4">
            <Alert>
              <p>{saveState === "conflict"
                ? "งานนี้ถูกแก้ไขหรือลบในอีกแท็บ การแก้ไขของคุณยังอยู่ในแท็บนี้ บันทึกเป็นสำเนาเพื่อเก็บทั้งสองฉบับ"
                : "บันทึกงานในเบราว์เซอร์ไม่ได้ งานเดิมยังอยู่ คุณสามารถส่งออก PDF หรือ Word แล้วลองบันทึกอีกครั้งเมื่อมีพื้นที่ว่าง"}</p>
              {copyError && <p>{copyError}</p>}
              <Button type="button" variant="outline" size="sm" className="mt-2" loading={copyingConflict}
                onClick={() => {
                  if (saveState === "conflict") void saveConflictCopy();
                  else void persistHistory().then(setSaveState);
                }}>
                {saveState === "conflict" ? "บันทึกเป็นสำเนา" : "ลองบันทึกอีกครั้ง"}
              </Button>
            </Alert>
          </div>
        )}
        {/* Mount the next screen and its Stepper together. The outgoing
            screen is removed immediately, so its controls never overlap. */}
          <motion.div key={view?.kind === "advancedInput" ? "input" : view?.kind ?? "none"} variants={screenFade} initial="initial" animate="animate">
            {stage !== 0 && stage !== 5 && stage < 7 && view ? (
              <div className={stage === 1 ? undefined : "mx-auto max-w-[45rem]"}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div key={withProcedure ? "procedure" : "jsa"} {...fadeSwap}>
                    {withProcedure ? (
                      <Stepper
                        steps={PROCEDURE_STEPS}
                        current={stage === 1 ? 1 : stage === 3 || stage === 6 ? 2 : 3}
                        onNavigate={(index) => goto(PROCEDURE_TRACK[index])}
                      />
                    ) : (
                      <Stepper current={Math.min(stage, 2)} onNavigate={(index) => goto(index as Stage)} />
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            ) : null}

            {view?.kind === "input" || view?.kind === "advancedInput" ? (
              // Keep a short history card at its content height. On wide screens,
              // give job titles and their two document buttons a little more room.
              <div className={`mx-auto grid items-start gap-4 sm:gap-6 ${view.kind === "advancedInput" ? "max-w-none" : "max-w-[45rem]"} ${showHistory ? "xl:max-w-none xl:grid-cols-[minmax(0,48fr)_minmax(0,52fr)]" : ""}`}>
                <div className={view.kind === "input" ? "work-panel min-w-0 p-3 sm:p-4" : "min-w-0"}>
                  <InputStep
                    mode={mode}
                    onModeChange={setMode}
                    jsaRules={config?.jsaRules}
                    onGenerate={handleGenerate}
                    onImportDraft={(draft, logo) => openNewDraft(draft, logo, "outside")}
                    advanced={view.kind === "advancedInput"}
                    onOpenAdvanced={() => goto(5)}
                    onCloseAdvanced={() => goto(0)}
                    onSkipToManual={handleSkipToManual}
                    onCancel={doc ? () => goto(1) : undefined}
                    onCancelGenerate={cancelGenerate}
                    busy={busy}
                    error={error}
                  />
                </div>
                <AnimatePresence initial={false} mode="wait">
                  {!busy && view.kind === "input" ? (
                    <HistoryList
                      key={`history-${libraryVersion}`}
                      onOpen={handleOpenHistory}
                      onOpenProcedure={handleOpenHistoryProcedure}
                      onCreateProcedure={handleCreateHistoryProcedure}
                    />
                  ) : null}
                </AnimatePresence>
              </div>
            ) : null}

            {view?.kind === "advancedProcedure" ? (
              <div className="min-w-0">
                <AdvancedDraftScreen kind="wp" jsaRules={config?.jsaRules} scope={historyId ?? undefined} description={procedureSourceText(view.doc)}
                  backLabel="กลับไปตรวจทาน JSA"
                  onBack={() => goto(1)}
                  parse={(answer) => parsePersonalProcedure(answer, view.doc, config?.procedure?.jsaReferenceLabel)}
                  onImport={(next) => {
                    updateProcedure(next);
                    setProcedureError(null);
                    setMode("procedure");
                    goto(3);
                  }} />
              </div>
            ) : null}

            {view?.kind === "revisionJsa" || view?.kind === "revisionWp" ? (
              <CommentRevisionScreen
                source={view.kind === "revisionWp"
                  ? { kind: "wp", doc: view.doc, procedure: view.procedure }
                  : { kind: "jsa", doc: view.doc }}
                draft={revisionDraft}
                onChange={(draft) => setRevision({ key: revisionKey, draft })}
                onBack={() => goto(view.kind === "revisionWp" ? 3 : 1)}
                onSave={async (result) => {
                  if (!historyId) throw new Error("เปิดงานจากประวัติแล้วลองบันทึกอีกครั้ง");
                  const selected = activeHistory.current;
                  const target = result.kind === "wp" ? 3 : 1;
                  const linkedProcedure = result.kind === "wp" ? result.procedure : procedure;
                  const { duplicateJob } = await import("./lib/backup");
                  const copy = await duplicateJob({
                    id: historyId,
                    savedAt: Date.now(),
                    doc: result.doc,
                    ...(linkedProcedure ? { procedure: linkedProcedure } : {}),
                  }, true);
                  if (activeHistory.current !== selected) return;
                  setRevision(null);
                  openHistoryEntry(copy, target);
                }}
              />
            ) : null}

            {view?.kind === "editing" ? (
              <EditorStep
                doc={view.doc}
                onDuplicate={async () => {
                  if (!historyId) return;
                  const { duplicateJob } = await import("./lib/backup");
                  const copy = await duplicateJob({ id: historyId, savedAt: Date.now(), doc: view.doc, ...(procedure ? { procedure } : {}) });
                  openHistoryEntry(copy, 1);
                }}
                onChange={setDoc}
                onRevise={historyId ? () => goto(7) : undefined}
                companyLogo={companyLogo}
                onCompanyLogoChange={setCompanyLogo}
                saveState={saveState}
                // JSA + Procedure: on to the procedure, drafted now from the
                // JSA as reviewed (or reopened if there is one already)
                onContinue={withProcedure ? () => handleCreateProcedure() : () => goto(2)}
                continueLabel={withProcedure ? "ถัดไป" : undefined}
                onStartOver={startOver}
                error={withProcedure ? (error ?? procedureError) : error}
              />
            ) : null}

            {/* The procedure takes as long as the JSA did, so it gets the same
                honest wait — elapsed counter and all — rather than a lone spinner
                on a button. Replaces the page content for the same reason
                InputStep does: the wait should be the only thing on screen.
                Covers the first-time draft (from the JSA editor, or the JSA
                PDF page's card) and stage 3's regenerate — computeView picks
                the right heading for whichever stage this is. */}
            {view?.kind === "procedureGenerating" ? (
              <div className="mx-auto max-w-[45rem]">
                <h1 className="text-2xl font-semibold sm:text-[1.75rem] text-navy">{view.heading}</h1>
                <GeneratingPanel stages={PROCEDURE_STAGES} onCancel={cancelCreateProcedure} />
              </div>
            ) : null}

            {view?.kind === "pdf" ? (
              <div className="mx-auto max-w-[45rem]">
                <PdfStep
                  doc={view.doc}
                  companyLogo={companyLogo}
                  config={config}
                  onBack={() => goto(1)}
                  onNewJsa={startOver}
                  onCreateProcedure={() => handleCreateProcedure()}
                  procedureBusy={procedureBusy}
                  procedureError={procedureError}
                  hasProcedure={!!procedure}
                />
              </div>
            ) : null}

            {/* Regenerating replaces the editor with the same full-page wait as a
                first-time draft, for the same reason: the old sub-steps must not
                stay on screen and editable while a response that's about to
                overwrite them is in flight — the AI's reply silently wins that
                race, so nothing here may be edited until it lands. (The busy
                state itself renders above, under "procedureGenerating".) */}
            {view?.kind === "procedureEditing" ? (
              <div className="mx-auto max-w-[45rem]">
                <ProcedureEditorStep
                  procedure={view.procedure}
                  jsa={doc}
                  onChange={updateProcedure}
                  onRevise={historyId ? () => goto(8) : undefined}
                  photos={photos}
                  onPhotoChange={updatePhoto}
                  onStepPhotosReplace={replaceStepPhotos}
                  saveState={saveState}
                  onContinue={() => goto(4)}
                  onBack={() => goto(1)}
                  onRegenerate={() => handleCreateProcedure({ force: true })}
                  stale={procedureStale}
                  error={procedureError}
                />
              </div>
            ) : null}

            {view?.kind === "procedurePdf" ? (
              <div className="mx-auto max-w-[45rem]">
                <ProcedurePdfStep
                  procedure={view.procedure}
                  doc={view.doc}
                  photos={photos}
                  companyLogo={companyLogo}
                  config={config}
                  onBack={() => goto(3)}
                  onNewJsa={startOver}
                />
              </div>
            ) : null}
          </motion.div>
      </main>

      <footer
        className={`mx-auto w-full max-w-[var(--page-max-w)] px-4 text-xs text-muted ${
          view?.kind === "editing" ||
          view?.kind === "procedureEditing"
            ? "pb-(--editor-scroll-clearance)"
            : "pb-3"
        }`}
      >
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-line pt-2 sm:justify-between">
          <p className="min-w-0 text-center sm:text-start">ร่างอาจผิดพลาดหรือตกหล่น โปรดตรวจสอบก่อนใช้งานจริง</p>
          {view?.kind === "input" && !busy ? <BackupControls /> : null}
        </div>
      </footer>
      <ChoiceDialog
        open={!!wpChoiceFor}
        title="ร่างขั้นตอนปฏิบัติงาน (WP) ด้วย"
        choices={[
          {
            label: "AI ในระบบ",
            description: "ร่างให้ทันที",
            icon: <Sparkles className="size-4" aria-hidden="true" />,
            recommended: jsaSourceDraft.load() !== "outside",
            onSelect: () => chooseWpAi("builtin"),
          },
          {
            label: "ใช้โมเดลภายนอก",
            description: "ChatGPT, Claude หรือ Gemini",
            icon: <ExternalLink className="size-4" aria-hidden="true" />,
            recommended: jsaSourceDraft.load() === "outside",
            onSelect: () => chooseWpAi("outside"),
          },
        ]}
        onCancel={() => setWpChoiceFor(null)}
      />
      <ConfirmDialog open={confirmLeaveUnsaved} title="เริ่มใหม่โดยไม่เก็บการแก้ไข?"
        description="การแก้ไขในแท็บนี้ยังไม่ได้บันทึก ย้อนกลับเพื่อบันทึกสำเนาหรือส่งออกก่อนออกจากงานได้"
        confirmLabel="เริ่มใหม่โดยไม่เก็บการแก้ไข"
        onCancel={() => setConfirmLeaveUnsaved(false)}
        onConfirm={() => { setConfirmLeaveUnsaved(false); resetToStart(); }} />
      <Toaster />
    </div>
  );
}
