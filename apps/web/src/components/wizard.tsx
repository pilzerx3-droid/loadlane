"use client";

import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Button, Card } from "@loadlane/ui";

export interface WizardStep {
  id: string;
  title: string;
  /** One short line under the title: what this step is for. */
  hint: string;
  /** True when everything this step needs is filled in. A step without required fields is always done. */
  done: boolean;
  /** True when the server reported a problem with a field of this step. */
  hasError?: boolean;
  /** The person may create the record from this step once every requirement is met. */
  canFinish?: boolean;
  children: ReactNode;
}

export interface Requirement {
  label: string;
  done: boolean;
}

export function progressOf(requirements: readonly Requirement[]): {
  percent: number;
  missing: string[];
} {
  const missing = requirements.filter((item) => !item.done).map((item) => item.label);
  const percent =
    requirements.length === 0
      ? 100
      : Math.round(((requirements.length - missing.length) / requirements.length) * 100);
  return { percent, missing };
}

/**
 * A form in steps. Every step stays in the page (hidden when not current), so the browser still
 * submits all fields together. The bar shows how much of the required information is in and names
 * what is still missing.
 */
export function Wizard({
  steps,
  requirements,
  submitLabel,
  pendingLabel,
  pending,
  cancelHref,
  errorSignal,
  disableSubmit = false,
}: {
  steps: WizardStep[];
  requirements: Requirement[];
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  cancelHref: string;
  /** Changes whenever the server answers, so a step with an error is opened. */
  errorSignal?: unknown;
  disableSubmit?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const { percent, missing } = progressOf(requirements);
  const last = index === steps.length - 1;
  const step = steps[index];

  useEffect(() => {
    const failed = steps.findIndex((item) => item.hasError);
    if (failed >= 0) setIndex(failed);
    // Only when the server answered; typing must not move the person around.
  }, [errorSignal]);

  const everythingDone = missing.length === 0;
  const showSubmit = last || (step?.canFinish === true && everythingDone);

  // Enter inside a text field must go to the next step, not send the form half finished.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.key !== "Enter" || target.tagName !== "INPUT" || last) return;
    event.preventDefault();
    if (step?.done) setIndex(index + 1);
  };

  return (
    <div className="space-y-5" onKeyDown={onKeyDown}>
      <Card className="space-y-3 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-semibold">
            Step {index + 1} of {steps.length}: {step?.title}
          </p>
          <p className="font-mono text-sm tabular-nums" aria-live="polite">
            {percent}%
          </p>
        </div>
        <div
          role="progressbar"
          aria-label="Required information entered"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 overflow-hidden rounded-full bg-border"
        >
          <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {everythingDone
            ? "Everything required is in. You can create it now."
            : `Still needed: ${missing.join(", ")}.`}
        </p>
        <ol className="flex flex-wrap gap-2">
          {steps.map((item, position) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => setIndex(position)}
                aria-current={position === index ? "step" : undefined}
                className={`flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-xs font-semibold ${
                  position === index
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border bg-card"
                }`}
              >
                {item.done && position !== index ? <Check className="size-3" aria-hidden /> : null}
                {position + 1}. {item.title}
              </button>
            </li>
          ))}
        </ol>
      </Card>

      {steps.map((item, position) => (
        <section
          key={item.id}
          hidden={position !== index}
          aria-labelledby={`wizard-${item.id}`}
          className="space-y-4"
        >
          <div>
            <h2 id={`wizard-${item.id}`} className="text-base font-semibold tracking-tight">
              {item.title}
            </h2>
            <p className="text-sm text-muted-foreground">{item.hint}</p>
          </div>
          {item.children}
        </section>
      ))}

      <div className="flex flex-wrap items-center gap-3">
        {index > 0 ? (
          <Button type="button" variant="outline" onClick={() => setIndex(index - 1)}>
            Back
          </Button>
        ) : null}
        {!last ? (
          <Button
            type="button"
            variant={showSubmit ? "outline" : "solid"}
            disabled={!step?.done}
            onClick={() => setIndex(index + 1)}
          >
            Next
          </Button>
        ) : null}
        {showSubmit ? (
          <Button type="submit" variant="solid" disabled={pending || disableSubmit}>
            {pending ? pendingLabel : submitLabel}
          </Button>
        ) : null}
        <Button asChild variant="ghost">
          <a href={cancelHref}>Cancel</a>
        </Button>
      </div>
    </div>
  );
}
