import { Card, CardDescription, CardHeader, CardTitle } from "@loadlane/ui";
import type { BoardItem, Kpis } from "../lib/detention-api";
import { formatUsd } from "../lib/detention-format";

/** The Detention numbers that matter on the overview: trucks waiting now and money not yet collected. */
export function DashboardDetentionCard({
  board,
  kpis,
}: {
  board: BoardItem[] | undefined;
  kpis: Kpis | undefined;
}) {
  const waiting = board?.filter((item) => item.phase === "waiting") ?? [];
  const inDetention = waiting.filter((item) => item.result.detentionMinutes > 0).length;
  const outstanding = kpis ? Math.max(0, kpis.billedCents - kpis.paidCents) : undefined;
  return (
    <Card className="p-5">
      <CardHeader>
        <CardTitle>Detention</CardTitle>
        <a href="/detention/board" className="text-sm underline">
          Open
        </a>
      </CardHeader>
      <CardDescription className="mb-3">Waiting time at your stops</CardDescription>
      <dl className="grid grid-cols-2 gap-3">
        <Figure label="Trucks waiting now" value={board ? String(waiting.length) : "–"} />
        <Figure
          label="Already in detention"
          value={board ? String(inDetention) : "–"}
          alert={inDetention > 0}
        />
        <Figure
          label="Could be billed (30 days)"
          value={kpis ? formatUsd(kpis.billableCents) : "–"}
        />
        <Figure
          label="Billed, not yet paid"
          value={outstanding === undefined ? "–" : formatUsd(outstanding)}
        />
      </dl>
    </Card>
  );
}

function Figure({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="rounded-control bg-muted p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={`mt-1 font-mono text-xl font-semibold tabular-nums ${alert ? "text-danger" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}
