import { useRef, useState } from "react";
import { formatBytes } from "../lib/format";
import { FileIcon, PlusIcon } from "./Icons";

interface Props {
  file: File | null;
  onFile: (file: File) => void;
  placeholder: string;
  hint: string;
  accept?: string;
}

/** The big area in the middle of the screen: tap to pick a file, or drop one on it. */
export function DropZone({ file, onFile, placeholder, hint, accept }: Props) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pick = () => input.current?.click();

  return (
    <div
      className={`picker${over ? " over" : ""}${file ? " has-file" : ""}`}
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
      <span className="picker-icon">{file ? <FileIcon /> : <PlusIcon />}</span>
      {file ? (
        <>
          <span className="picker-name">{file.name}</span>
          <span className="picker-size">{formatBytes(file.size)}</span>
          <span className="picker-change">Change</span>
        </>
      ) : (
        <>
          <span className="picker-label">{placeholder}</span>
          <span className="picker-hint">{hint}</span>
        </>
      )}
    </div>
  );
}
