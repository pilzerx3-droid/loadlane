"use client";

import { useState } from "react";
import { Card, Input, Label } from "@loadlane/ui";
import { calculateRoi } from "../lib/detention-roi";
import { formatUsd } from "../lib/detention-format";

function number(value: string, fallback: number): number {
  const parsed = Number(value.replaceAll(",", ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** The ROI calculator: the visitor's own numbers, a plain multiplication. */
export function DetentionRoi() {
  const [trucks, setTrucks] = useState("10");
  const [hours, setHours] = useState("3");
  const [rate, setRate] = useState("75");
  const [collected, setCollected] = useState("0");
  const result = calculateRoi({
    trucks: number(trucks, 0),
    detentionHoursPerWeek: number(hours, 0),
    hourlyRateCents: Math.round(number(rate, 0) * 100),
    collectedPercent: number(collected, 0),
  });

  const field = (
    id: string,
    label: string,
    value: string,
    set: (value: string) => void,
    hint: string,
  ) => (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode="decimal"
        value={value}
        onChange={(event) => set(event.target.value)}
      />
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="space-y-4 p-5">
        {field("roi-trucks", "Trucks", trucks, setTrucks, "How many trucks you run")}
        {field(
          "roi-hours",
          "Waiting hours beyond free time, per truck and week",
          hours,
          setHours,
          "Time spent waiting after the first 2 hours",
        )}
        {field(
          "roi-rate",
          "Detention rate (USD per hour)",
          rate,
          setRate,
          "What your customers agreed to pay",
        )}
        {field(
          "roi-collected",
          "Share you already collect (%)",
          collected,
          setCollected,
          "Most small fleets collect little of it",
        )}
      </Card>
      <Card className="flex flex-col justify-center space-y-2 p-6" aria-live="polite">
        <p className="text-sm text-muted-foreground">
          Money you&apos;re leaving on the table per year
        </p>
        <p className="font-mono text-5xl font-semibold tabular-nums">
          {formatUsd(result.leftOnTableCents)}
        </p>
        <p className="text-sm text-muted-foreground">
          At your numbers all detention is {formatUsd(result.yearlyDetentionCents)} a year. Loadlane
          Detention costs {formatUsd(result.yearlyPriceCents)} a year at the placeholder price.
        </p>
        <p className="text-xs text-muted-foreground">
          An estimate from the numbers you entered. What you can collect depends on your contracts
          and your customers.
        </p>
      </Card>
    </div>
  );
}
