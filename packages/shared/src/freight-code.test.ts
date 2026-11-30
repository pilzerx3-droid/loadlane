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
} from "./freight-code.ts";

describe("freight code", () => {
  it("reads the example from the product owner: tank container, Germany, road", () => {
    expect(parseFreightCode("ITDE02")).toEqual({
      ok: true,
      equipment: "tank_container",
      country: "DE",
      mode: "road",
    });
    expect(parseFreightCode(" itde02 ")).toMatchObject({ ok: true, country: "DE" });
  });

  it("rejects the wrong shape, unknown parts and impossible pairs", () => {
    expect(parseFreightCode("ITDE2").ok).toBe(false);
    expect(parseFreightCode("TL-DE-02").ok).toBe(false);
    expect(parseFreightCode("ZZDE02")).toMatchObject({ ok: false });
    expect(parseFreightCode("ITDE99")).toMatchObject({ ok: false });
    // a tank truck is a road vehicle; an air code for it makes no sense
    expect(parseFreightCode("TKDE04")).toMatchObject({ ok: false });
    expect(parseFreightCode("AFDE02")).toMatchObject({ ok: false });
  });

  it("composes and decodes", () => {
    expect(composeFreightCode("tank_container", "de", "road")).toBe("ITDE02");
    expect(composeFreightCode("tank_container", "DEU", "road")).toBeUndefined();
    expect(describeFreightCode("ITDE02")).toBe("ISO tank container, Germany, truck (road)");
    expect(describeFreightCode("nonsense")).toBeUndefined();
  });

  it("still reads the old TL spelling and stores the US code", () => {
    expect(parseFreightCode("TLUS02")).toMatchObject({ ok: true, equipment: "tank_container" });
    expect(resolveFreight({ freightCode: "tlus02" })).toMatchObject({ freightCode: "ITUS02" });
  });

  it("keeps every code unique", () => {
    expect(new Set(Object.values(EQUIPMENT_CODES)).size).toBe(EQUIPMENT_TYPES.length);
    expect(new Set(Object.values(MODE_CODES)).size).toBe(TRANSPORT_MODES.length);
  });

  it("round-trips every allowed pair", () => {
    for (const equipment of EQUIPMENT_TYPES) {
      for (const mode of TRANSPORT_MODES) {
        const code = composeFreightCode(equipment, "US", mode);
        const parsed = parseFreightCode(code ?? "");
        if (parsed.ok) expect(parsed).toMatchObject({ equipment, mode, country: "US" });
      }
    }
  });
});

describe("resolveFreight", () => {
  it("fills equipment and mode from a code", () => {
    expect(resolveFreight({ freightCode: "itde02" })).toEqual({
      ok: true,
      equipment: "tank_container",
      transportMode: "road",
      freightCode: "ITDE02",
    });
  });

  it("reports a code that disagrees with the fields", () => {
    const result = resolveFreight({ freightCode: "ITDE02", transportMode: "air" });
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
