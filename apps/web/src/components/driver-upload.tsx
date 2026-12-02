"use client";

import { Camera, CheckCircle2, FileUp } from "lucide-react";
import { useRef, useState } from "react";
import { Card, cn } from "@loadlane/ui";

const TYPES = [
  ["proof_of_delivery", "Proof of delivery"],
  ["photo", "Photo"],
  ["delivery_note", "Delivery note"],
  ["bill_of_lading", "Bill of lading"],
  ["other", "Other"],
] as const;

/**
 * Sends a photo or document (for example the signed delivery receipt) for this transport. It sits
 * right under the job details and has two big buttons: take a photo, or choose a file. Choosing a
 * file sends it at once.
 */
export function DriverUpload({ token }: { token: string }) {
  const [type, setType] = useState("proof_of_delivery");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  async function send(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file || file.size === 0) return;
    setBusy(true);
    setError(undefined);
    const data = new FormData();
    data.set("type", type);
    data.set("file", file, file.name);
    try {
      const response = await fetch(`/d/${encodeURIComponent(token)}/documents`, {
        method: "POST",
        body: data,
      });
      const json = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (response.ok && json.ok) {
        setSent((list) => [file.name || "Photo", ...list]);
      } else {
        setError(json.message ?? "That could not be sent. Please try again.");
      }
    } catch {
      setError("Loadlane could not be reached. Check your connection.");
    } finally {
      setBusy(false);
      input.value = "";
    }
  }

  const big = cn(
    "flex min-h-24 w-full flex-col items-center justify-center gap-1.5 rounded-card px-4 py-4 text-center text-base font-bold transition-opacity",
    busy ? "pointer-events-none opacity-50" : "",
  );
  return (
    <Card className="space-y-4 border-2 border-accent p-4" aria-label="Send a photo or document">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Send a photo or file</h2>
        <p className="text-sm text-muted-foreground">
          For example the signed receipt. Your dispatcher sees it right away.
        </p>
      </div>

      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label="Take a photo"
        onChange={(event) => void send(event.currentTarget)}
      />
      <input
        ref={picker}
        type="file"
        accept="image/*,application/pdf"
        className="sr-only"
        aria-label="Choose a file"
        onChange={(event) => void send(event.currentTarget)}
      />

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => camera.current?.click()}
          className={cn(big, "bg-accent text-accent-foreground")}
        >
          <Camera aria-hidden="true" className="size-7" />
          Take photo
        </button>
        <button
          type="button"
          onClick={() => picker.current?.click()}
          className={cn(big, "border-2 border-accent text-foreground")}
        >
          <FileUp aria-hidden="true" className="size-7" />
          Choose file
        </button>
      </div>

      <div>
        <label htmlFor="driver-doc-type" className="mb-1 block text-[13px] font-semibold">
          What is it?
        </label>
        <select
          id="driver-doc-type"
          value={type}
          onChange={(event) => setType(event.target.value)}
          className="h-11 w-full border border-border bg-card px-4 text-sm"
        >
          {TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-muted-foreground">
          PDF, JPEG, PNG, WebP or HEIC, up to 10 MB.
        </p>
      </div>

      {busy ? (
        <p role="status" className="text-sm font-semibold">
          Sending…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-semibold text-danger">
          {error}
        </p>
      ) : null}
      {sent.length > 0 ? (
        <ul className="space-y-1.5" aria-label="Sent files">
          {sent.map((name, index) => (
            <li
              key={`${name}-${index}`}
              className="flex items-center gap-2 text-sm font-semibold text-positive"
            >
              <CheckCircle2 aria-hidden="true" className="size-5 shrink-0" />
              <span className="min-w-0 truncate">Sent: {name}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
