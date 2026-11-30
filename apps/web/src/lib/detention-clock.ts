// What the driver sees on the Detention clock (ADR 0026). Pure functions, so they can be tested.

export type ClockPhase = "before_arrival" | "early" | "free_time" | "detention" | "left";

export interface ClockInput {
  arrivedAt: string | null;
  departedAt: string | null;
  clockStartAt: string | null;
  freeTimeEndsAt: string | null;
}

export interface ClockView {
  phase: ClockPhase;
  /** Milliseconds to show as the big number, or null when there is none. */
  displayMs: number | null;
  headline: string;
}

/** 3725000 becomes "1:02:05". Negative values count as zero. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function clockView(input: ClockInput, now: Date): ClockView {
  if (input.arrivedAt === null) {
    return {
      phase: "before_arrival",
      displayMs: null,
      headline: "Tap Arrived when you reach the facility.",
    };
  }
  const arrived = new Date(input.arrivedAt).getTime();
  if (input.departedAt !== null) {
    const left = new Date(input.departedAt).getTime();
    return { phase: "left", displayMs: left - arrived, headline: "Time at the facility" };
  }
  const clockStart = input.clockStartAt === null ? arrived : new Date(input.clockStartAt).getTime();
  const freeEnd =
    input.freeTimeEndsAt === null ? clockStart : new Date(input.freeTimeEndsAt).getTime();
  const time = now.getTime();
  if (time < clockStart) {
    return {
      phase: "early",
      displayMs: clockStart - time,
      headline: "You are early. The clock starts at your appointment.",
    };
  }
  if (time < freeEnd) {
    return { phase: "free_time", displayMs: freeEnd - time, headline: "Free time left" };
  }
  return { phase: "detention", displayMs: time - freeEnd, headline: "Detention time running" };
}
