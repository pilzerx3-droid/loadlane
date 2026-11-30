import { describe, expect, it } from "vitest";
import { UnconfiguredSmsProvider } from "./sms.ts";

describe("UnconfiguredSmsProvider", () => {
  it("says it is not configured and refuses to send, with a stable code", async () => {
    const provider = new UnconfiguredSmsProvider();
    expect(provider.configured).toBe(false);
    await expect(provider.send()).rejects.toMatchObject({
      response: { code: "sms_not_configured", statusCode: 503 },
    });
  });
});
