import { useEffect, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import "./generatingMotion.css";

const WAITING = "รอคำตอบจากระบบ";
const STILL_WAITING = "ยังไม่ได้รับคำตอบ";
const MATRIX_COLUMNS = Array.from({ length: 16 }, (_, index) => index % 4);

/** A waiting state, not simulated server telemetry. */
export function GeneratingPanel({ onCancel, typicalMinSeconds = 60, typicalMaxSeconds = 180 }: {
  onCancel?: () => void;
  stages?: readonly string[];
  typicalMinSeconds?: number;
  typicalMaxSeconds?: number;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [showEstimate, setShowEstimate] = useState(false);

  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // Give the hidden text its first paint before starting the CSS reveal.
    let nextFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      nextFrame = requestAnimationFrame(() => setShowEstimate(true));
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(nextFrame);
    };
  }, []);

  const takingLonger = elapsed >= typicalMaxSeconds;
  const estimate = [
    "โดยทั่วไป",
    "ประมาณ",
    ` ${Math.round(typicalMinSeconds / 60)}–${Math.round(typicalMaxSeconds / 60)} นาที`,
  ];

  return <section className="t-generating mt-4 rounded-card border border-line bg-raised p-5">
    <div className="flex items-center gap-3">
      <span className="t-matrix shrink-0" data-variant="scan" aria-hidden="true">
        {MATRIX_COLUMNS.map((column, index) => <i key={index} style={{ "--d": column } as CSSProperties} />)}
      </span>
      <p role="status" className="sr-only">{takingLonger ? STILL_WAITING : WAITING}</p>
      <div className="t-think min-w-0 flex-1 font-medium" aria-hidden="true">
        <span className="t-think-sizer">{WAITING}</span>
        <span className="t-think-sizer">{STILL_WAITING}</span>
        <span className={`t-think-text${takingLonger ? " is-exit" : ""}`} data-text={WAITING}>{WAITING}</span>
        <span className={`t-think-text${takingLonger ? "" : " is-enter-start"}`} data-text={STILL_WAITING}>{STILL_WAITING}</span>
      </div>
      {onCancel ? <button type="button" onClick={onCancel} className="ml-auto flex shrink-0 items-center gap-1 rounded-lg p-2 text-sm text-muted hover:text-navy"><X className="size-4" aria-hidden="true" />ยกเลิก</button> : null}
    </div>
    <p className="mt-3 text-sm text-muted">
      ผ่านไป {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} นาที
      <span className="sr-only"> · {estimate.join("")}</span>
      <span className="t-stream" aria-hidden="true">
        {estimate.map((part, index) => (
          <span key={part} className={`t-stream-w${showEstimate ? " is-in" : ""}`} style={{ "--word-index": index } as CSSProperties}>
            {index === 0 ? " · " : ""}{part}
          </span>
        ))}
      </span>
    </p>
    {takingLonger ? <p className="mt-2 text-sm text-muted">รอต่อหรือยกเลิกแล้วลองใหม่ได้</p> : null}
  </section>;
}
