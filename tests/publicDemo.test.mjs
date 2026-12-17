import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { parseOrders } from "../lib/csv.ts";
import { CHAOS_CSV } from "../lib/chaosScenario.ts";

// The public demo build reads NEXT_PUBLIC_PUBLIC_DEMO when page.tsx is first
// evaluated, so this flag must be set before the module is imported. Node's
// test runner isolates each file in its own process, so this never leaks into
// the other test files.
process.env.NEXT_PUBLIC_PUBLIC_DEMO = "1";

test("public demo: 6 messages → resolve C16 → approve → export 1 of 50 changed", async (t) => {
  const dom = new JSDOM('<div id="app"></div>', {
    url: "http://127.0.0.1:3217",
  });
  const w = dom.window;
  Object.assign(globalThis, {
    window: w,
    document: w.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: Page } = await import("../app/page.tsx");
  const root = createRoot(document.querySelector("#app"));
  t.after(async () => {
    await act(async () => root.unmount());
    w.close();
  });
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error("The public demo must work offline");
  });
  await act(async () => root.render(createElement(Page)));

  const button = (label) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === label,
    );

  // Auto-loaded 50-row chaos CSV + the 6 public-demo messages, analyzed locally.
  assert.equal(
    document.querySelector(".drop strong").textContent,
    "50-orders-chaos.csv",
  );
  assert.equal(document.querySelector("textarea").value.split("\n").length, 6);
  // 6 changes: 5 ready proposals + 1 duplicate-name Minji hold (C06 / C16).
  assert.equal(document.querySelectorAll("article").length, 6);
  assert.equal(document.querySelectorAll(".warn").length, 1);
  assert.ok(document.querySelector(".demo-guide"));
  assert.ok(!document.querySelector("[role=switch]"));
  assert.deepEqual(
    Array.from(
      document.querySelectorAll(".filters code"),
      (el) => el.textContent,
    ),
    ["6", "5", "1", "0"],
  );
  assert.deepEqual(
    Array.from(document.querySelectorAll(".candidates button")).map(
      (b) => b.textContent,
    ),
    ["C06 (M·3p)", "C16 (XL·1p)"],
  );

  // The walkthrough's deliberate human choice: confirm the hold belongs to C16.
  await act(async () =>
    document.querySelector('[aria-label="C16 switch to candidate"]').click(),
  );
  assert.equal(document.querySelectorAll(".warn").length, 0);
  assert.ok(
    document.querySelector('article:first-child [aria-label="C16 approve"]'),
  );
  assert.ok(button("Save approved CSV").disabled);

  // Approve only C16 and export the approved CSV.
  await act(async () =>
    document.querySelector('[aria-label="C16 approve"]').click(),
  );
  let blob, download;
  t.mock.method(URL, "createObjectURL", (b) => {
    blob = b;
    return "blob:dummy";
  });
  w.HTMLAnchorElement.prototype.click = function () {
    download = this.download;
  };
  await act(async () => button("Save approved CSV").click());
  assert.equal(download, "orderpatch-approved.csv");

  // Exactly one of the 50 rows changed (C16 XL → L); the other 49 are untouched.
  const exported = parseOrders(await blob.text());
  const original = parseOrders(CHAOS_CSV);
  assert.equal(exported.length, 50);
  assert.deepEqual(
    exported,
    original.map((o) => (o.order_id === "C16" ? { ...o, size: "L" } : o)),
  );
  await act(async () => button("50-Order Chaos Demo").click());
  await act(async () => button("Analyze change requests").click());
  assert.equal(document.querySelectorAll("article").length, 15);
  assert.ok(!document.querySelector(".demo-guide"));
  assert.equal(network.mock.callCount(), 0);
});
