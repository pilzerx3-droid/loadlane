"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  STOP_EVENT_LABELS,
  formatInZone,
  geofenceState,
  type StopEventType,
} from "@loadlane/shared";
import { Button, Card } from "@loadlane/ui";
import { driverDetentionEventAction } from "../app/driver-actions";
import { clockView, formatDuration, type ClockView } from "../lib/detention-clock";
import { DRIVER_FAILURE_MESSAGES, type DriverDetentionView } from "../lib/driver-api";
import { Notice } from "./notices";

type View = DriverDetentionView;
type Stop = View["stops"][number];

/** How many readings in a row must agree before the geofence records arrival or departure. */
const AGREEING_READINGS = 2;

/**
 * The current time, ticking. It is empty on the server and during the first render in the browser, so
 * the server's page and the browser's first render always agree; the clock appears right after.
 */
function useNow(intervalMs: number): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * The driver's Detention panel (ADR 0026): the current stop, the clock and the big buttons. The
 * geofence helps only while this page is open and position sharing is on; the buttons always work and
 * count as much. The driver never sees a rate.
 */
export function DriverDetention({
  token,
  initial,
  sharing,
}: {
  token: string;
  initial: View;
  /** Whether the driver agreed to share a position (from the job view). */
  sharing: boolean;
}) {
  const [view, setView] = useState(initial);
  const [message, setMessage] = useState<string | undefined>();
  const [auto, setAuto] = useState<"off" | "waiting" | "inside" | "outside" | "denied">("off");
  const [pending, startTransition] = useTransition();
  const now = useNow(1000);

  const current = view.stops.find((stop) => stop.nextEvents.length > 0);
  const currentId = current?.stopId;
  const fence = current?.geofence ?? null;
  const hasArrived = current?.events.some((event) => event.type === "arrived") ?? false;
  const streak = useRef<{ state: string; count: number }>({ state: "", count: 0 });
  const busy = useRef(false);

  function send(
    stop: Stop,
    type: StopEventType,
    source: "driver" | "geofence",
    occurredAt: Date,
    position?: { latitude: number; longitude: number; accuracyM: number | null },
  ) {
    busy.current = true;
    startTransition(async () => {
      const result = await driverDetentionEventAction(token, {
        stopId: stop.stopId,
        type,
        source,
        occurredAt: occurredAt.toISOString(),
        ...(position ?? {}),
      });
      busy.current = false;
      if (result.ok) {
        setView(result.view);
        setMessage(undefined);
      } else {
        setMessage(DRIVER_FAILURE_MESSAGES[result.reason]);
      }
    });
  }

  // The geofence: while sharing is on and the current stop has a fence, readings can record arrival
  // and departure. Two readings in a row must agree, and unclear readings change nothing.
  useEffect(() => {
    if (!sharing || !fence || !currentId || !("geolocation" in navigator)) {
      setAuto("off");
      return;
    }
    setAuto("waiting");
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const state = geofenceState(
          fence,
          { latitude: position.coords.latitude, longitude: position.coords.longitude },
          Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
        );
        setAuto(state === "unclear" ? "waiting" : state);
        if (state === "unclear") {
          streak.current = { state: "", count: 0 };
          return;
        }
        streak.current =
          streak.current.state === state
            ? { state, count: streak.current.count + 1 }
            : { state, count: 1 };
        if (streak.current.count < AGREEING_READINGS || busy.current) return;
        const stop = viewRef.current.stops.find((item) => item.stopId === currentId);
        if (!stop) return;
        const arrived = stop.events.some((event) => event.type === "arrived");
        const report = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyM: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
        };
        const when = new Date(position.timestamp);
        if (!arrived && state === "inside") send(stop, "arrived", "geofence", when, report);
        else if (arrived && state === "outside") send(stop, "departed", "geofence", when, report);
      },
      (error) => setAuto(error.code === error.PERMISSION_DENIED ? "denied" : "waiting"),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
    // `send` only uses refs and stable setters.
  }, [sharing, fence?.latitude, fence?.longitude, fence?.radiusM, currentId, hasArrived]);

  const viewRef = useRef(view);
  viewRef.current = view;

  if (!view.enabled || view.stops.length === 0) return null;
  const shown = current ?? view.stops[view.stops.length - 1];
  if (!shown) return null;
  const clock: ClockView = now
    ? clockView(shown.clock, now)
    : { phase: "before_arrival", displayMs: null, headline: "Starting the clock…" };
  const timeZone = shown.facility.timezone;

  return (
    <Card className="space-y-4 rounded-[1.75rem] p-5 shadow-sm" aria-label="Waiting time">
      <div>
        <p className="font-mono text-xs text-muted-foreground uppercase">
          Stop {shown.sequence} · {shown.type === "pickup" ? "Pickup" : "Delivery"}
        </p>
        <h2 className="text-lg font-semibold">{shown.facility.name}</h2>
        <p className="text-sm text-muted-foreground">
          {shown.facility.addressLine1}, {shown.facility.city}, {shown.facility.state}
        </p>
        <p className="text-sm text-muted-foreground">
          Appointment {formatInZone(shown.appointmentStart, timeZone)}
        </p>
      </div>

      <div
        className={`rounded-[1.5rem] border p-5 text-center ${
          clock.phase === "detention"
            ? "border-danger bg-danger/10"
            : clock.phase === "free_time"
              ? "border-accent/60 bg-accent/10"
              : "border-border bg-muted"
        }`}
        aria-live="polite"
      >
        {clock.displayMs !== null ? (
          <p className="font-mono text-5xl font-semibold tabular-nums">
            {clock.phase === "detention" ? "+" : ""}
            {formatDuration(clock.displayMs)}
          </p>
        ) : null}
        <p className="mt-1 text-sm">{clock.headline}</p>
        {clock.phase === "free_time" || clock.phase === "detention" ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Free time is {shown.freeTimeMinutes / 60} hours, counted from{" "}
            {shown.clock.clockStartAt
              ? formatInZone(shown.clock.clockStartAt, timeZone)
              : "arrival"}
            .
          </p>
        ) : null}
      </div>

      {message ? <Notice>{message}</Notice> : null}

      {shown.nextEvents.length > 0 ? (
        <div className="flex flex-col gap-2">
          {shown.nextEvents.map((type, index) => (
            <Button
              key={type}
              size="lg"
              variant={index === 0 || type === "departed" ? "solid" : "outline"}
              className="h-14 text-base"
              disabled={pending}
              onClick={() => send(shown, type, "driver", new Date())}
            >
              {STOP_EVENT_LABELS[type]}
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-sm font-medium">You left this stop. Thank you.</p>
      )}

      <ul className="space-y-1 text-sm text-muted-foreground">
        {shown.events.map((event) => (
          <li key={event.type}>
            {STOP_EVENT_LABELS[event.type]} {formatInZone(event.occurredAt, timeZone)}
            {event.source === "geofence" ? " (detected by position)" : ""}
          </li>
        ))}
      </ul>

      <p className="text-xs text-muted-foreground">{autoText(sharing, fence !== null, auto)}</p>
    </Card>
  );
}

function autoText(
  sharing: boolean,
  hasFence: boolean,
  auto: "off" | "waiting" | "inside" | "outside" | "denied",
): string {
  if (!hasFence) return "The buttons record your times. This facility has no map circle set up.";
  if (!sharing)
    return "Automatic detection is off because position sharing is off. The buttons always work.";
  if (auto === "denied") return "Your phone did not allow location access. Use the buttons.";
  const where =
    auto === "inside"
      ? "You are at the facility."
      : auto === "outside"
        ? "You are away from it."
        : "";
  return `Automatic detection works only while this page is open. ${where} If it misses something, tap the buttons.`.replace(
    "  ",
    " ",
  );
}
