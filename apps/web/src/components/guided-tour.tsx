"use client";

import { useEffect, useState } from "react";
import { Button, Card } from "@loadlane/ui";
import type { TourStep } from "../lib/tour-steps";

const STORAGE_KEY = "loadlane-tour-done";

function seen(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return true; // without storage, never nag
  }
}

function markSeen(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // storage may be blocked; the tour can still be opened by hand
  }
}

/** A short tour, shown once on the first visit and any time from the button. */
export function GuidedTour({ steps }: { steps: TourStep[] }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!seen()) setOpen(true);
  }, []);

  const close = () => {
    markSeen();
    setOpen(false);
    setIndex(0);
  };
  const step = steps[index];
  const last = index === steps.length - 1;

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Take the tour
      </Button>
      {open && step ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        >
          <Card className="w-full max-w-md space-y-4 p-6">
            <p className="text-xs text-muted-foreground">
              Step {index + 1} of {steps.length}
            </p>
            <h2 id="tour-title" className="text-lg font-semibold tracking-tight">
              {step.title}
            </h2>
            <p className="text-sm">{step.text}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="ghost" onClick={close}>
                Skip
              </Button>
              <div className="flex gap-2">
                {index > 0 ? (
                  <Button type="button" variant="outline" onClick={() => setIndex(index - 1)}>
                    Back
                  </Button>
                ) : null}
                {step.href && step.action ? (
                  <Button asChild variant="outline">
                    <a href={step.href} onClick={close}>
                      {step.action}
                    </a>
                  </Button>
                ) : null}
                <Button type="button" onClick={last ? close : () => setIndex(index + 1)}>
                  {last ? "Done" : "Next"}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      ) : null}
    </>
  );
}
