"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Button, Card } from "@loadlane/ui";
import type { TourStep } from "../lib/tour-steps";

const STORAGE_KEY = "loadlane-tour";
const START_EVENT = "loadlane:tour-start";

interface TourState {
  /** False once the person finished or skipped. */
  active: boolean;
  index: number;
}

function read(): TourState | undefined {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return undefined;
    const parsed = JSON.parse(raw) as Partial<TourState>;
    return { active: parsed.active === true, index: Number(parsed.index) || 0 };
  } catch {
    return undefined;
  }
}

function write(state: TourState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage may be blocked; the tour then lasts for this page only
  }
}

/** The button that opens the tour again, on the dashboard. */
export function TourButton() {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => window.dispatchEvent(new Event(START_EVENT))}
    >
      Take the tour
    </Button>
  );
}

/**
 * The guided tour as a panel that stays on every page until it is finished or skipped, so the
 * person can click through to a step's page and work there. It starts by itself on the first visit.
 */
export function GuidedTour({ steps }: { steps: TourStep[] }) {
  const pathname = usePathname();
  const [state, setState] = useState<TourState>({ active: false, index: 0 });

  useEffect(() => {
    const saved = read();
    // First visit (nothing saved): start. Storage blocked: stay quiet.
    if (saved === undefined) {
      try {
        window.localStorage.setItem("loadlane-probe", "1");
        window.localStorage.removeItem("loadlane-probe");
        const first = { active: true, index: 0 };
        write(first);
        setState(first);
      } catch {
        // never nag without storage
      }
    } else {
      setState(saved);
    }
    const restart = () => {
      const fresh = { active: true, index: 0 };
      write(fresh);
      setState(fresh);
    };
    window.addEventListener(START_EVENT, restart);
    return () => window.removeEventListener(START_EVENT, restart);
  }, []);

  const move = useCallback((next: TourState) => {
    write(next);
    setState(next);
  }, []);

  const step = steps[state.index];
  const stepHref = step?.href;
  const stepTarget = step?.target;
  const stepDoneAt = step?.doneAt;
  const onPage = stepHref !== undefined && pathname === stepHref;

  // The saved record's page shows the step is done: move on without a click.
  useEffect(() => {
    if (!state.active || !stepDoneAt || !new RegExp(stepDoneAt).test(pathname)) return;
    const next = { active: true, index: Math.min(state.index + 1, steps.length - 1) };
    write(next);
    setState(next);
  }, [pathname, state.active, state.index, stepDoneAt, steps.length]);

  // Mark the field the step asks for, while the person is on that page.
  useEffect(() => {
    if (!state.active || !onPage || stepTarget === undefined) return;
    const found = Array.from(document.querySelectorAll<HTMLElement>(stepTarget));
    for (const element of found) element.classList.add("tour-highlight");
    found[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
    return () => {
      for (const element of found) element.classList.remove("tour-highlight");
    };
  }, [state.active, state.index, onPage, stepTarget]);

  if (!state.active || !step) return null;
  const last = state.index === steps.length - 1;
  const here = onPage;
  const percent = Math.round((state.index / (steps.length - 1)) * 100);

  return (
    <aside
      aria-label="Guided tour"
      className="fixed right-4 bottom-4 z-40 w-[min(22rem,calc(100vw-2rem))]"
    >
      <Card className="space-y-3 p-4 shadow-lg">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Getting started: step {state.index + 1} of {steps.length}
          </p>
          <button
            type="button"
            className="text-xs underline"
            onClick={() => move({ active: false, index: state.index })}
          >
            Skip tour
          </button>
        </div>
        <div
          role="progressbar"
          aria-label="Tour progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 overflow-hidden rounded-full bg-border"
        >
          <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
        </div>
        <h2 className="text-base font-semibold tracking-tight">{step.title}</h2>
        <p className="text-sm">{step.text}</p>
        {here ? (
          <p className="text-sm font-medium">
            You are on the right page. Do it now, then press Next.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {state.index > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => move({ active: true, index: state.index - 1 })}
            >
              Back
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            {step.href && step.action && !here ? (
              <Button asChild variant="outline" size="sm">
                <a href={step.href}>{step.action}</a>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() =>
                last
                  ? move({ active: false, index: 0 })
                  : move({ active: true, index: state.index + 1 })
              }
            >
              {last ? "Finish" : "Next"}
            </Button>
          </div>
        </div>
      </Card>
    </aside>
  );
}
