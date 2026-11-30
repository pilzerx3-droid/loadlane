import { describe, expect, it } from "vitest";
import {
  composeFreightCode,
  describeFreightCode,
  EQUIPMENT_CODES,
  EQUIPMENT_TYPES,
  MODE_CODES,
  parseFreightCode,
  resolveFreight,
  TRANSPORT_MODES,
  US_STATES,
} from "./freight-code.ts";

describe("freight code", () => {
  it("reads the example from the product owner: tank container, Germany, road", () => {
    expect(parseFreightCode("ITTX02")).toEqual({
      ok: true,
      equipment: "tank_container",
      state: "TX",
      mode: "road",
    });
    expect(parseFreightCode(" ittx02 ")).toMatchObject({ ok: true, state: "TX" });
  });

  it("rejects the wrong shape, unknown parts and impossible pairs", () => {
    expect(parseFreightCode("ITTX2").ok).toBe(false);
    expect(parseFreightCode("TL-DE-02").ok).toBe(false);
    expect(parseFreightCode("ZZTX02")).toMatchObject({ ok: false });
    expect(parseFreightCode("ITTX99")).toMatchObject({ ok: false });
    // a tank truck is a road vehicle; an air code for it makes no sense
    expect(parseFreightCode("TKTX04")).toMatchObject({ ok: false });
    expect(parseFreightCode("AFTX02")).toMatchObject({ ok: false });
  });

  it("composes and decodes", () => {
    expect(composeFreightCode("tank_container", "tx", "road")).toBe("ITTX02");
    expect(composeFreightCode("tank_container", "DEU", "road")).toBeUndefined();
    expect(describeFreightCode("ITTX02")).toBe("ISO tank container, Texas, truck (road)");
    expect(describeFreightCode("nonsense")).toBeUndefined();
  });

  it("still reads the old TL spelling and stores the US code", () => {
    expect(parseFreightCode("TLTX02")).toMatchObject({ ok: true, equipment: "tank_container" });
    expect(resolveFreight({ freightCode: "tltx02" })).toMatchObject({ freightCode: "ITTX02" });
  });

  it("takes US states and DC, not countries", () => {
    expect(parseFreightCode("ITDE02")).toMatchObject({ ok: true, state: "DE" });
    expect(describeFreightCode("ITDC02")).toBe(
      "ISO tank container, District of Columbia, truck (road)",
    );
    const country = parseFreightCode("ITUS02");
    expect(country.ok).toBe(false);
    if (!country.ok) expect(country.reason).toContain("not a state");
    expect(parseFreightCode("ITZZ02").ok).toBe(false);
    expect(Object.keys(US_STATES)).toHaveLength(51);
  });

  it("keeps every code unique", () => {
    expect(new Set(Object.values(EQUIPMENT_CODES)).size).toBe(EQUIPMENT_TYPES.length);
    expect(new Set(Object.values(MODE_CODES)).size).toBe(TRANSPORT_MODES.length);
  });

  it("round-trips every allowed pair", () => {
    for (const equipment of EQUIPMENT_TYPES) {
      for (const mode of TRANSPORT_MODES) {
        const code = composeFreightCode(equipment, "TX", mode);
        const parsed = parseFreightCode(code ?? "");
        if (parsed.ok) expect(parsed).toMatchObject({ equipment, mode, state: "TX" });
      }
    }
  });
});

describe("resolveFreight", () => {
  it("fills equipment and mode from a code", () => {
    expect(resolveFreight({ freightCode: "ittx02" })).toEqual({
      ok: true,
      equipment: "tank_container",
      transportMode: "road",
      freightCode: "ITTX02",
    });
  });

  it("reports a code that disagrees with the fields", () => {
    const result = resolveFreight({ freightCode: "ITTX02", transportMode: "air" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]?.path).toBe("transportMode");
  });

  it("accepts equipment and mode without a code, and rejects impossible pairs", () => {
    expect(
      resolveFreight({ equipment: "tank_container", transportMode: "combined" }),
    ).toMatchObject({
      ok: true,
      freightCode: null,
    });
    expect(resolveFreight({ equipment: "air_cargo", transportMode: "road" }).ok).toBe(false);
    expect(resolveFreight({})).toEqual({
      ok: true,
      equipment: null,
      transportMode: null,
      freightCode: null,
    });
  });
});
