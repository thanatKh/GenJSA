import { useId, useRef } from "react";
import { FileUp } from "lucide-react";

export function AnswerFilePicker({ onFile, disabled, dragging, fileName }: {
  onFile: (file: File) => void;
  disabled?: boolean;
  dragging: boolean;
  fileName?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onClick={() => input.current?.click()}
        className={`grid min-h-28 w-full content-center justify-items-center gap-1 rounded-xl border-2 border-dashed px-4 py-3 text-center text-navy focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:opacity-50 ${dragging ? "border-navy bg-navy-soft" : "border-navy/45 bg-navy-soft/50 enabled:cursor-pointer enabled:hover:border-navy enabled:hover:bg-navy-soft"}`}
      >
        <FileUp className="size-6" aria-hidden="true" />
        <span id={`${id}-label`} className="text-sm font-semibold">เลือกไฟล์คำตอบ</span>
        <span id={`${id}-hint`} className="wrap-anywhere text-xs text-muted">
          {fileName ? `${fileName} · รองรับ .json และ .txt` : ".json หรือ .txt"}
          <span className="hidden pointer-fine:inline"> · {dragging ? "วางไฟล์คำตอบที่นี่" : "ลากไฟล์มาวางที่นี่"}</span>
        </span>
      </button>
      <input ref={input} type="file" accept=".json,.txt,application/json,text/plain" className="hidden"
        disabled={disabled}
        aria-label="เลือกไฟล์คำตอบจาก AI"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }} />
    </>
  );
}
