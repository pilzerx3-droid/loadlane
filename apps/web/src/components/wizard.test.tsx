import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { progressOf, Wizard } from "./wizard";

describe("progressOf", () => {
  it("counts what is done and names what is missing", () => {
    expect(
      progressOf([
        { label: "customer", done: true },
        { label: "stop 1 location", done: false },
        { label: "stop 2 location", done: false },
        { label: "times", done: true },
      ]),
    ).toEqual({ percent: 50, missing: ["stop 1 location", "stop 2 location"] });
    expect(progressOf([]).percent).toBe(100);
  });
});

function html(firstDone: boolean): string {
  return renderToStaticMarkup(
    <Wizard
      pending={false}
      requirements={[{ label: "a name", done: firstDone }]}
      submitLabel="Create it"
      pendingLabel="Saving"
      cancelHref="/x"
      steps={[
        { id: "a", title: "First", hint: "h", done: firstDone, children: <input name="a" /> },
        { id: "b", title: "Second", hint: "h", done: true, children: <input name="b" /> },
      ]}
    />,
  );
}

describe("Wizard", () => {
  it("shows what is missing and blocks Next until the step is done", () => {
    const markup = html(false);
    expect(markup).toContain("Still needed: a name.");
    expect(markup).toContain('aria-valuenow="0"');
    expect(markup).toMatch(/<button[^>]*\sdisabled=""[^>]*>Next<\/button>/);
    expect(markup).not.toContain("Create it");
  });

  it("keeps every step in the page so all fields are submitted together", () => {
    const markup = html(true);
    expect(markup).toContain('name="a"');
    expect(markup).toContain('name="b"');
    expect(markup).toContain('aria-valuenow="100"');
    expect(markup).toContain("Everything required is in.");
    expect(markup).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>Next<\/button>/);
  });
});
