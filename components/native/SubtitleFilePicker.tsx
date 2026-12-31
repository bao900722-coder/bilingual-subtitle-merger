"use client";

import type { RefObject } from "react";

export function SubtitleFilePicker({ id, fileName, onChange, disabled, inputRef }: {
  id: string;
  fileName?: string;
  onChange: (file: File | null) => void;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="ss-translate-picker">
      <label className="ss-translate-picker-button" htmlFor={id}>
        Choose subtitle file
        <input ref={inputRef} id={id} className="ss-file-input" type="file" accept=".srt,.vtt"
          disabled={disabled} onChange={event => onChange(event.target.files?.[0] ?? null)} />
      </label>
      <span className="ss-translate-picker-name" role="status">{fileName || "No file selected"}</span>
    </div>
  );
}
