import { describe, expect, it } from "vitest";
import { isEmailAddress } from "./email-address";

describe("isEmailAddress", () => {
  it("accepts ordinary addresses, including every letter of the alphabet", () => {
    for (const address of [
      "customer@example.com",
      "dispatch.team@sub.mail-server.example.org",
      "ops+tracking@acme.co",
      "s@s.ss",
      "SUSAN@SALES.COM",
    ]) {
      expect(isEmailAddress(address), address).toBe(true);
    }
  });

  it("refuses text that is not an address", () => {
    for (const text of [
      "",
      "customer",
      "customer@",
      "@example.com",
      "customer@example",
      "cust omer@example.com",
      "a@b@c.com",
      `${"x".repeat(250)}@a.com`,
    ]) {
      expect(isEmailAddress(text), text).toBe(false);
    }
  });
});
