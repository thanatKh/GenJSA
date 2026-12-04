import { useState, type DragEvent } from "react";

export function useAnswerFileDrop(onFile: (file: File) => void, disabled = false) {
  const [dragging, setDragging] = useState(false);
  return {
    dragging: dragging && !disabled,
    dropProps: {
      onDragOver(event: DragEvent) {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        if (!disabled) setDragging(true);
      },
      onDragLeave(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop(event: DragEvent) {
        const file = event.dataTransfer.files[0];
        if (!file) return;
        event.preventDefault();
        setDragging(false);
        if (!disabled) onFile(file);
      },
    },
  };
}
