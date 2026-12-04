import { useRef, useState } from "react";
import { formatBytes } from "../lib/format";
import { isNative } from "../lib/native";

interface Props {
  file: File | null;
  onFile: (file: File) => void;
  label: string;
  hint: string;
  accept?: string;
}

export function DropZone({ file, onFile, label, hint, accept }: Props) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pick = () => input.current?.click();

  return (
    <div
      className={`drop${over ? " over" : ""}${file ? " has-file" : ""}`}
      role="button"
      tabIndex={0}
      onClick={pick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const dropped = e.dataTransfer.files[0];
        if (dropped) onFile(dropped);
      }}
    >
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onFile(picked);
          e.target.value = "";
        }}
      />
      {file ? (
        <>
          <strong className="drop-name">{file.name}</strong>
          <span className="muted">{formatBytes(file.size)} · {isNative ? "tap" : "click"} to change</span>
        </>
      ) : (
        <>
          <strong>{label}</strong>
          <span className="muted">{hint}</span>
        </>
      )}
    </div>
  );
}
