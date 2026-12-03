import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * A card that can be folded: the title stays visible, the content opens on a click. It is plain HTML
 * (`<details>`), so it works without JavaScript and in server-rendered pages. Use it for secondary
 * sections so that a page shows its main task first and not everything at once.
 */
export function Fold({
  title,
  hint,
  defaultOpen = false,
  className,
  children,
}: {
  title: string;
  /** A short line next to the title, for example a count. */
  hint?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details
      open={defaultOpen}
      className={cn(
        "group min-w-0 rounded-card border border-border bg-card text-foreground shadow-sm",
        className,
      )}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="text-lg font-semibold tracking-tight">{title}</span>
          {hint ? <span className="ml-2 text-sm text-muted-foreground">{hint}</span> : null}
        </span>
        <span
          aria-hidden="true"
          className="text-2xl leading-none text-muted-foreground transition-transform group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="space-y-3 px-5 pb-5">{children}</div>
    </details>
  );
}
