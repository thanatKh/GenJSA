/* Attach one optional photo to a work-procedure sub-step (1.1, 1.2…).
 *
 * Three ways in, because the people using this are on a phone at the job site
 * or on a desktop with a screenshot in the clipboard: the photo button (the
 * file picker, which offers the camera directly on mobile), drag-and-drop
 * onto the sub-step's row, and Ctrl-V into the sub-step's text box — only
 * when the clipboard holds an image; a normal text paste is left alone.
 * Pasting into the text box (rather than a separate drop zone, as when photos
 * were per main step) targets the sub-step being edited. Main steps have
 * their own focusable photo slot for pasting an overview image.
 *
 * Photos are downscaled on the way in (lib/photo.ts), then persisted in
 * IndexedDB (lib/photoStore.ts) so an accidental refresh on a phone mid-review
 * doesn't lose them — they still never reach the backend, never reach
 * ProcedureDocument or history.ts's own JSON (see StepPhoto in
 * lib/pdf/layout.ts for why), and are still tied to this device's browser
 * only, same as the rest of history.ts.
 */

import { useState } from "react";
import { ImagePlus, LoaderCircle, Trash2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { Button, FieldError } from "../../components/ui";
import { collapse, instantCollapse, popIn } from "../../lib/motion";
import type { StepPhoto } from "../../lib/pdf/layout";
import { usePhotoInput } from "./usePhotoInput";

/** The line under each procedure editor's heading that says how photos get
 * in. Drag-and-drop and Ctrl+V have nothing on screen of their own, so
 * without it nobody finds them — they're only mentioned where a mouse and
 * keyboard are (pointer-fine); a phone gets just the button. */
export function PhotoHint({ note }: { note?: string }) {
  return (
    <p className="mt-1 text-sm text-muted">
      แนบรูปได้ที่หัวข้อและทุกขั้นตอนย่อย
      <span className="hidden pointer-fine:inline">
        {" "}เลือกไฟล์ ลากรูปมาวาง หรือคลิกช่องรูปของหัวข้อหรือช่องข้อความขั้นตอนย่อย แล้วกด Ctrl+V (Mac ใช้ ⌘V)
      </span>
      {note ? ` (${note})` : null}
    </p>
  );
}

/** Icon button in the sub-step row's action column, beside the delete button */
export function PhotoButton({
  label,
  busy,
  onClick,
}: {
  label: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-lg"
      aria-label={label}
      aria-busy={busy}
      title={label}
      disabled={busy}
      onClick={onClick}
      className="mt-1 text-muted hover:text-navy pointer-coarse:size-11"
    >
      {busy ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <ImagePlus className="size-4" aria-hidden="true" />
      )}
    </Button>
  );
}

/** The photo slot of a main step's own heading ("1.", "2.1") — the overview
 * picture for the whole step, above its sub-steps. Keyed photoKey(step, 0).
 * Empty: a text button (the sub-steps' icon buttons sit in a row of their own,
 * this one has no row), plus a focusable target for paste and drop.
 * Filled: the preview with ลบรูปภาพ. */
export function StepPhotoSlot({
  label,
  photo,
  onChange,
}: {
  /** "1" or "2.1", as printed on the heading */
  label: string;
  photo: StepPhoto | undefined;
  onChange: (photo: StepPhoto | null) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const input = usePhotoInput(onChange);

  return (
    <div
      {...input.dropProps(setDragging)}
      onPaste={input.onPaste}
      tabIndex={0}
      role="group"
      aria-label={`ช่องรูปภาพประกอบหัวข้อ ${label}`}
      className={`mt-1 rounded-field transition-colors focus:outline-2 focus:outline-offset-2 focus:outline-ring ${dragging ? "bg-navy-soft" : ""}`}
    >
      <AnimatePresence initial={false}>
        {photo ? (
          <PhotoPreview
            key="photo"
            photo={photo}
            label={`รูปภาพประกอบหัวข้อ ${label}`}
            onRemove={() => onChange(null)}
          />
        ) : null}
      </AnimatePresence>
      {photo ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-busy={input.busy}
          disabled={input.busy}
          onClick={input.openPicker}
          className="-ml-2 text-sm text-muted hover:text-navy pointer-coarse:min-h-11"
        >
          {input.busy ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <ImagePlus className="size-4" aria-hidden="true" />
          )}
          เพิ่มรูปภาพประกอบหัวข้อ {label}
        </Button>
      )}
      <span className="hidden text-xs text-muted pointer-fine:inline">
        คลิกที่นี่แล้วกด Ctrl+V / ⌘V
      </span>
      <FieldError>{input.error}</FieldError>
      {input.fileInput}
    </div>
  );
}

/** The attached photo, shown under the sub-step's text */
export function PhotoPreview({
  photo,
  label,
  onRemove,
}: {
  photo: StepPhoto;
  label: string;
  onRemove: () => void;
}) {
  const reduceMotion = useReducedMotion();
  return (
    // Height + fade in and out, so removing a photo doesn't make the rows
    // below jump. The -m-1/p-1 pair gives the (clipped-while-animating)
    // wrapper room for the buttons' focus rings without changing the layout.
    <motion.div {...(reduceMotion ? instantCollapse : collapse)} className="-m-1 overflow-hidden p-1">
    <div className="mt-2 flex flex-wrap items-start gap-2 sm:flex-nowrap">
      {/* Keyed on the image: scales in when added and again when replaced */}
      <motion.img
        key={photo.data}
        {...(reduceMotion ? {} : popIn)}
        src={photo.data}
        alt={label}
        style={{ aspectRatio: photo.ratio, width: `${photo.ratio * 10}rem` }}
        className="h-auto max-h-40 min-w-0 max-w-full rounded-xl border border-line object-contain"
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onRemove}
        className="text-muted hover:bg-danger-soft hover:text-danger-text pointer-coarse:min-h-11"
      >
        <Trash2 className="size-4" aria-hidden="true" />
        ลบรูปภาพ
      </Button>
    </div>
    </motion.div>
  );
}
