import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The actions talk to the API; this test only looks at what the page offers.
vi.mock("../app/intake-actions", () => ({
  readAndCreateAction: () => Promise.resolve({}),
  createFromDraftAction: () => Promise.resolve({}),
}));

import { OrderIntake } from "./order-intake";

describe("OrderIntake", () => {
  it("offers one big button that reads the pasted e-mail and creates the transport", () => {
    const html = renderToStaticMarkup(<OrderIntake customers={[]} locations={[]} />);
    expect(html).toContain("Create a transport from the customer");
    expect(html).toContain("Read e-mail and create transport");
    expect(html).toContain("Nothing is ever guessed");
    // No review until something was read.
    expect(html).not.toContain("Check and complete");
  });
});
