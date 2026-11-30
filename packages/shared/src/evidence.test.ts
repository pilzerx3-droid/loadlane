import { describe, expect, it } from "vitest";
import {
  assessEvidence,
  trailHasImpossibleJump,
  trustedTrail,
  type EvidenceEvent,
  type TrailPoint,
} from "./evidence.ts";

const FENCE = { latitude: 32.78, longitude: -96.8, radiusM: 300 };
const INSIDE = { latitude: 32.7801, longitude: -96.8001 };
const FAR = { latitude: 32.9, longitude: -96.8 }; // ~13 km away

const at = (minute: number) => new Date(Date.UTC(2030, 0, 1, 12, minute)).toISOString();

function event(overrides: Partial<EvidenceEvent> = {}): EvidenceEvent {
  return {
    type: "arrived",
    source: "driver",
    occurredAt: at(0),
    recordedAt: at(0),
    latitude: INSIDE.latitude,
    longitude: INSIDE.longitude,
    accuracyM: 15,
    ...overrides,
  };
}
const point = (minute: number, position = INSIDE, skewMin = 0): TrailPoint => ({
  ...position,
  accuracyM: 10,
  recordedAt: at(minute),
  receivedAt: at(minute + skewMin),
});

describe("assessEvidence", () => {
  it("is strong when it was reported at once, the position fits and other reports agree", () => {
    const result = assessEvidence(event(), FENCE, [point(-2), point(1)]);
    expect(result.level).toBe("strong");
    expect(result.reasons.join(" ")).toContain("inside");
  });

  it("is supported with a fitting position but no trail", () => {
    const result = assessEvidence(event(), FENCE, []);
    expect(result.level).toBe("supported");
    expect(result.reasons.join(" ")).toContain("No position reports from around that time");
  });

  it("is supported by the trail alone when the button carried no position", () => {
    const result = assessEvidence(event({ latitude: null, longitude: null }), FENCE, [point(1)]);
    expect(result.level).toBe("supported");
  });

  it("is weak without any position and without a trail", () => {
    expect(assessEvidence(event({ latitude: null, longitude: null }), FENCE, []).level).toBe(
      "weak",
    );
  });

  it("is weak when the report came long after the stated time (a backdated tap)", () => {
    const result = assessEvidence(event({ recordedAt: at(90) }), FENCE, [point(-2), point(1)]);
    expect(result.level).toBe("weak");
    expect(result.reportDelaySeconds).toBe(90 * 60);
    expect(result.reasons.join(" ")).toContain("rests on the device clock");
  });

  it("is weak and says so when the position is outside although the truck 'arrived'", () => {
    const result = assessEvidence(
      event({ latitude: FAR.latitude, longitude: FAR.longitude }),
      FENCE,
      [],
    );
    expect(result.level).toBe("weak");
    expect(result.reasons.join(" ")).toContain("OUTSIDE");
  });

  it("is weak when positions received around that time contradict the event", () => {
    const result = assessEvidence(event(), FENCE, [point(1, FAR)]);
    expect(result.level).toBe("weak");
    expect(result.reasons.join(" ")).toContain("do NOT agree");
  });

  it("checks departure the other way round: outside is what supports it", () => {
    const departed = event({ type: "departed", latitude: FAR.latitude, longitude: FAR.longitude });
    expect(assessEvidence(departed, FENCE, [point(1, FAR)]).level).toBe("strong");
    expect(assessEvidence(event({ type: "departed" }), FENCE, []).level).toBe("weak");
  });

  it("never lifts a dispatcher entry above manual", () => {
    const result = assessEvidence(event({ source: "dispatcher" }), FENCE, [point(1)]);
    expect(result.level).toBe("manual");
  });

  it("cannot judge a position without a facility circle", () => {
    const result = assessEvidence(event(), null, []);
    expect(result.level).toBe("weak");
    expect(result.reasons.join(" ")).toContain("no map circle");
  });

  it("is weak for a position with a very wide accuracy circle", () => {
    const result = assessEvidence(event({ accuracyM: 900 }), { ...FENCE, radiusM: 3000 }, []);
    expect(result.level).toBe("weak");
  });
});

describe("the truck's unit collected by Loadlane", () => {
  const unit = (
    minute: number,
    position = INSIDE,
    origin: TrailPoint["origin"] = "provider_telematics",
  ): TrailPoint => ({
    ...point(minute, position),
    origin,
  });

  it("makes a prompt tap strong even without the phone's own position", () => {
    const result = assessEvidence(event({ latitude: null, longitude: null }), FENCE, [unit(1)]);
    expect(result.level).toBe("strong");
    expect(result.reasons.join(" ")).toContain("collected by Loadlane directly");
  });

  it("does not do that when the unit's data was only sent by the carrier", () => {
    const result = assessEvidence(event({ latitude: null, longitude: null }), FENCE, [
      unit(1, INSIDE, "carrier_telematics"),
    ]);
    expect(result.level).toBe("supported");
  });

  it("trusts the provider's time even when it reached us late, but not a position from the future", () => {
    const late = { ...unit(0), receivedAt: at(120) };
    expect(trustedTrail([late])).toEqual([late]);
    const future = { ...unit(30), receivedAt: at(0) };
    expect(trustedTrail([future])).toEqual([]);
  });

  it("stays weak when the unit disagrees", () => {
    const result = assessEvidence(event(), FENCE, [unit(1, FAR)]);
    expect(result.level).toBe("weak");
  });

  it("stays weak for a late report even with a provider unit", () => {
    const result = assessEvidence(event({ recordedAt: at(90) }), FENCE, [unit(1)]);
    expect(result.level).toBe("weak");
  });
});

describe("trail checks", () => {
  it("ignores trail points whose device clock disagrees with the server's", () => {
    const honest = point(0);
    const skewed = point(0, INSIDE, 45);
    expect(trustedTrail([honest, skewed])).toEqual([honest]);
  });

  it("a backdated trail does not corroborate an event", () => {
    // positions claim to be from the event time but reached the server 45 minutes later
    const result = assessEvidence(event(), FENCE, [point(0, INSIDE, 45)]);
    expect(result.level).toBe("supported"); // own position only; the trail is not trusted
    expect(result.reasons.join(" ")).toContain("No position reports from around that time");
  });

  it("finds a jump no truck can drive", () => {
    expect(trailHasImpossibleJump([point(0, INSIDE), point(1, FAR)])).toBe(true);
    expect(trailHasImpossibleJump([point(0, INSIDE), point(30, FAR)])).toBe(false);
  });
});
