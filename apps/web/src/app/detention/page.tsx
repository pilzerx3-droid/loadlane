import type { Metadata } from "next";
import { Button, Card } from "@loadlane/ui";
import { BoardTable, KpiBreakdown, KpiTiles } from "../../components/detention-board";
import { DetentionRoi } from "../../components/detention-roi";
import { Logo } from "../../components/logo";
import { SAMPLE_BOARD, SAMPLE_KPIS } from "../../lib/detention-sample";
import { PRICE_PER_TRUCK_MONTH_CENTS } from "../../lib/detention-roi";
import { formatUsd } from "../../lib/detention-format";
import { getViewer } from "../../lib/viewer";

export const metadata: Metadata = {
  title: "Detention",
  description:
    "Loadlane Detention records how long your trucks wait at shippers and receivers, warns the broker in time and builds a claim you can prove.",
};
// The header reads the visitor's session to show the right button; the page is public either way.
export const dynamic = "force-dynamic";

const STEPS = [
  {
    title: "Your driver taps one button",
    text: "A link on the driver's phone, no app and no login. Arrived, Docked, Departed. If the driver agrees to share the position, the truck entering and leaving the facility is also detected.",
  },
  {
    title: "The broker hears about it in time",
    text: "30 minutes before the free time ends, when detention starts and when the truck leaves, the broker or shipper gets a short e-mail with the facts.",
  },
  {
    title: "One click makes the claim",
    text: "A PDF with the timeline, how the time was counted, the amount, a map of the geofence and the photos. E-mailed from the app. You see which claims are paid.",
  },
];

const FAQ = [
  {
    q: "Does it track my drivers all the time?",
    a: "No. The driver sees a consent screen first and can decline. Position is used only while the page is open, it is shown with its time, and the buttons work without it.",
  },
  {
    q: "What if the phone does not report a position?",
    a: "Browsers do not deliver reliable location in the background. That is why every event can also be tapped by hand, and every event shows who or what recorded it.",
  },
  {
    q: "Is a claim legally binding?",
    a: "Whether a customer owes detention depends on your contract with them. The claim states recorded times and the terms you set. The legal wording of the claim and the terms of use are not written yet.",
  },
  {
    q: "Which systems does it connect to?",
    a: "None yet. Electronic logging devices and telematics are not connected. There is an interface prepared for them, nothing more.",
  },
];

export default async function DetentionLandingPage() {
  const viewer = await getViewer();
  const signedIn = viewer !== "not_configured" && viewer.kind === "ok";
  const hasDetention =
    signedIn &&
    viewer.viewer.active !== undefined &&
    viewer.viewer.active.modules.includes("detention");

  return (
    <div className="min-h-screen">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <Logo />
          <nav aria-label="Page sections" className="hidden items-center gap-5 text-sm sm:flex">
            <a href="#dashboard" className="hover:underline">
              Dashboard
            </a>
            <a href="#roi" className="hover:underline">
              What it&apos;s worth
            </a>
            <a href="#pricing" className="hover:underline">
              Pricing
            </a>
          </nav>
          <Button asChild variant={hasDetention ? "solid" : "outline"} size="sm">
            <a href={hasDetention ? "/detention/board" : "/login"}>
              {hasDetention ? "Open your dashboard" : signedIn ? "Open Loadlane" : "Sign in"}
            </a>
          </Button>
        </div>
      </header>

      <main>
        <section className="mx-auto max-w-5xl px-4 pt-14 pb-10">
          <p className="font-mono text-sm text-muted-foreground">Loadlane Detention</p>
          <h1 className="mt-2 max-w-3xl text-4xl leading-tight font-semibold tracking-tight sm:text-5xl">
            Get paid for every hour your truck waits.
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-muted-foreground">
            Loadlane records how long your trucks sit at shippers and receivers, warns the broker
            before the free time ends and builds a claim you can prove. For owner-operators and
            fleets of 1 to 50 trucks.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <a href={signedIn ? "/" : "/login"}>Start the 14-day trial</a>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href="#dashboard">See the dashboard</a>
            </Button>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            No payment is taken yet. A trial is switched on for you after sign-in.
          </p>
        </section>

        <section className="mx-auto max-w-5xl px-4 py-10" aria-labelledby="how-heading">
          <h2 id="how-heading" className="text-2xl font-semibold tracking-tight">
            How it works
          </h2>
          <ol className="mt-5 grid gap-4 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <Card className="h-full space-y-2 p-5">
                  <p className="font-mono text-sm text-muted-foreground">Step {index + 1}</p>
                  <h3 className="text-base font-semibold">{step.title}</h3>
                  <p className="text-sm text-muted-foreground">{step.text}</p>
                </Card>
              </li>
            ))}
          </ol>
        </section>

        <section
          id="dashboard"
          className="mx-auto max-w-5xl space-y-4 px-4 py-10"
          aria-labelledby="dashboard-heading"
        >
          <h2 id="dashboard-heading" className="text-2xl font-semibold tracking-tight">
            The dashboard
          </h2>
          <Card className="border-warning/50 bg-warning/10 p-3 text-sm">
            <strong>Sample data.</strong> The companies, drivers and loads below are invented. The
            times are counted by the same rules the product uses: 2 hours free, 75 USD per hour,
            15-minute steps.
          </Card>
          <KpiTiles kpis={SAMPLE_KPIS} />
          <BoardTable items={SAMPLE_BOARD} canOpen={false} />
          <KpiBreakdown kpis={SAMPLE_KPIS} />
        </section>

        <section
          id="roi"
          className="mx-auto max-w-5xl space-y-4 px-4 py-10"
          aria-labelledby="roi-heading"
        >
          <h2 id="roi-heading" className="text-2xl font-semibold tracking-tight">
            What waiting costs you
          </h2>
          <DetentionRoi />
        </section>

        <section
          id="pricing"
          className="mx-auto max-w-5xl space-y-4 px-4 py-10"
          aria-labelledby="pricing-heading"
        >
          <h2 id="pricing-heading" className="text-2xl font-semibold tracking-tight">
            Pricing
          </h2>
          <Card className="max-w-xl space-y-3 p-6">
            <p className="font-mono text-4xl font-semibold tabular-nums">
              {formatUsd(PRICE_PER_TRUCK_MONTH_CENTS)}
              <span className="text-base font-normal text-muted-foreground">
                {" "}
                per truck and month
              </span>
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>14-day trial</li>
              <li>Driver link, live dashboard, warnings to your customers, claim PDFs</li>
              <li>No contract, no setup fee</li>
            </ul>
            <p className="text-xs text-muted-foreground">
              Placeholder price. The final price and the payment are not set up yet, and nothing is
              charged.
            </p>
          </Card>
        </section>

        <section className="mx-auto max-w-5xl space-y-4 px-4 py-10" aria-labelledby="faq-heading">
          <h2 id="faq-heading" className="text-2xl font-semibold tracking-tight">
            Straight answers
          </h2>
          <dl className="grid gap-4 md:grid-cols-2">
            {FAQ.map((item) => (
              <Card key={item.q} className="space-y-1 p-5">
                <dt className="text-sm font-semibold">{item.q}</dt>
                <dd className="text-sm text-muted-foreground">{item.a}</dd>
              </Card>
            ))}
          </dl>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto max-w-5xl px-4 py-6 text-sm text-muted-foreground">
          Loadlane Detention is part of Loadlane. Terms of use and privacy policy are being written.
        </div>
      </footer>
    </div>
  );
}
