"use client";

import { Camera, UploadCloud } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { cn } from "@loadlane/ui";

const TYPES = [
  ["proof_of_delivery", "Proof of delivery"],
  ["bill_of_lading", "Bill of lading"],
  ["delivery_note", "Delivery note"],
  ["photo", "Photo"],
  ["other", "Other"],
] as const;

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*";

function Zone({ dragging }: { dragging: boolean }) {
  const { pending } = useFormStatus();
  return (
    <label
      htmlFor="document-file"
      className={cn(
        "flex cursor-pointer flex-col items-center gap-2 rounded-card border-2 border-dashed px-6 py-9 text-center transition-colors",
        "border-accent bg-accent/10 hover:bg-accent/20 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
        dragging ? "bg-accent/30" : "",
        pending ? "pointer-events-none opacity-60" : "",
      )}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <UploadCloud aria-hidden="true" className="size-6" />
      </span>
      <span className="text-lg font-semibold tracking-tight">
        {pending ? "Uploading…" : "Drop files here or click to choose"}
      </span>
      <span className="text-sm text-muted-foreground">
        You can also paste a copied screenshot with Ctrl+V. PDF, JPEG, PNG, WebP or HEIC, up to 10
        MB each.
      </span>
    </label>
  );
}

/**
 * The upload area of the files card: big, in the accent color, with drag and drop, paste and a choice
 * of file type. Choosing, dropping or pasting files sends them at once; the server action checks the
 * content, size and permission again.
 */
export function DocumentDropzone({
  action,
}: {
  action: (formData: FormData) => void | Promise<void>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function send(files: FileList | File[]) {
    const input = inputRef.current;
    if (!input || files.length === 0) return;
    const transfer = new DataTransfer();
    for (const file of Array.from(files)) transfer.items.add(file);
    input.files = transfer.files;
    formRef.current?.requestSubmit();
  }

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const files = event.clipboardData?.files;
      if (files && files.length > 0) {
        event.preventDefault();
        send(files);
      }
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  return (
    <form
      ref={formRef}
      action={action}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        send(event.dataTransfer.files);
      }}
      className="space-y-3"
    >
      <input
        ref={inputRef}
        id="document-file"
        name="file"
        type="file"
        multiple
        accept={ACCEPT}
        className="sr-only"
        onChange={(event) => send(event.currentTarget.files ?? [])}
      />
      <Zone dragging={dragging} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <label htmlFor="document-type" className="font-semibold">
          What are you sending?
        </label>
        <select
          id="document-type"
          name="type"
          defaultValue="proof_of_delivery"
          className="h-9 rounded-control border border-border bg-card px-3 text-sm"
        >
          {TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <Camera aria-hidden="true" className="size-4" /> On a phone, choose "Take photo".
        </span>
      </div>
    </form>
  );
}
