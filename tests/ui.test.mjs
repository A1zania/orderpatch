import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { parseOrders } from "../lib/csv.ts";

// This file exercises the local workflow even in a public-demo build shell.
process.env.NEXT_PUBLIC_PUBLIC_DEMO = "0";

test("upload, review, approve, download, undo and network failure", async () => {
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
  await act(async () => root.render(createElement(Page)));
  assert.equal(document.querySelectorAll(".example").length, 2);
  assert.equal(document.querySelectorAll("article").length, 0);
  const file = document.querySelector("[type=file]");
  const csv = readFileSync("samples/orders.csv", "utf8");
  Object.defineProperty(file, "files", {
    value: [{ name: "demo.csv", size: csv.length, text: async () => csv }],
  });
  await act(async () =>
    file.dispatchEvent(new w.Event("change", { bubbles: true })),
  );
  const ta = document.querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      w.HTMLTextAreaElement.prototype,
      "value",
    ).set.call(ta, "A01 L로\n민지 L로\n준호 두 장으로");
    ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  });
  const btn = (s) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === s,
    );
  const click = async (s) => act(async () => btn(s).click());
  await click("변경 요청 분석");
  assert.equal(document.querySelectorAll("article").length, 3);
  assert.equal(document.querySelectorAll(".warn").length, 1);
  assert.ok(btn("승인본 CSV 저장").disabled);
  const filter = async (label) =>
    act(async () =>
      Array.from(document.querySelectorAll(".filters button"))
        .find((b) => b.textContent.startsWith(label))
        .click(),
    );
  await filter("보류");
  assert.equal(document.querySelectorAll("article").length, 1);
  assert.equal(btn("승인"), undefined);
  await filter("검토 대기");
  await click("승인");
  assert.equal(document.activeElement.getAttribute("aria-label"), "A02 승인");
  await filter("승인 완료");
  assert.equal(document.querySelectorAll("article").length, 1);
  assert.equal(document.querySelector("ins").textContent, "L");
  file.files[0] = { name: "bad.csv", size: 5, text: async () => "bad" };
  await act(async () =>
    file.dispatchEvent(new w.Event("change", { bubbles: true })),
  );
  assert.ok(document.querySelector("[role=alert]"));
  assert.equal(document.querySelector(".drop strong").textContent, "demo.csv");
  let blob, download;
  URL.createObjectURL = (b) => {
    blob = b;
    return "blob:dummy";
  };
  w.HTMLAnchorElement.prototype.click = function () {
    download = this.download;
  };
  await click("승인본 CSV 저장");
  assert.equal(download, "orderpatch-approved.csv");
  const orig = parseOrders(csv);
  assert.deepEqual(parseOrders(await blob.text()), [
    { ...orig[0], size: "L" },
    ...orig.slice(1),
  ]);
  await click("취소");
  assert.ok(btn("승인본 CSV 저장").disabled);
  globalThis.fetch = async () => ({ ok: false });
  await act(async () => document.querySelector("[type=checkbox]").click());
  await click("변경 요청 분석");
  assert.ok(document.querySelector("[role=alert]"));
  assert.equal(btn("승인본 CSV 저장"), undefined);
  await act(async () => root.unmount());
  w.close();
});

async function mount() {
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
  await act(async () => root.render(createElement(Page)));
  const button = (label) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === label,
    );
  const click = (el) => act(async () => el.click());
  const type = async (value) => {
    const ta = document.querySelector("textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        w.HTMLTextAreaElement.prototype,
        "value",
      ).set.call(ta, value);
      ta.dispatchEvent(new w.Event("input", { bubbles: true }));
    });
  };
  const upload = async (csv, name = "demo.csv") => {
    const file = document.querySelector("[type=file]");
    Object.defineProperty(file, "files", {
      configurable: true,
      value: [{ name, size: csv.length, text: async () => csv }],
    });
    await act(async () =>
      file.dispatchEvent(new w.Event("change", { bubbles: true })),
    );
  };
  const filter = async (label) =>
    act(async () =>
      Array.from(document.querySelectorAll(".filters button"))
        .find((b) => b.textContent.startsWith(label))
        .click(),
    );
  const close = async () => {
    await act(async () => root.unmount());
    w.close();
  };
  return { w, act, button, click, type, upload, filter, close };
}

test("candidate click resolves duplicate-name hold and keeps existing approvals", async () => {
  const { button, click, type, upload, filter, close } = await mount();
  const csv = readFileSync("samples/orders.csv", "utf8");
  await upload(csv);
  await type("A01 L로\n민지 L로\n준호 두 장으로");
  await click(button("변경 요청 분석"));
  assert.equal(document.querySelectorAll("article").length, 3);
  assert.equal(document.querySelectorAll(".warn").length, 1);
  // Approve A01 before resolving the ambiguous 민지 request.
  await click(button("승인"));
  assert.ok(document.querySelector('[aria-label="A01 승인 취소"]'));
  assert.equal(
    document.querySelector("[role=status]").textContent,
    "요청 3건 · 보류 1건 · 승인 1건",
  );
  await filter("보류");
  assert.equal(document.querySelectorAll("article").length, 1);
  const candidate = document.querySelector('[aria-label="A03 후보로 전환"]');
  assert.ok(candidate);
  assert.equal(candidate.textContent, "A03");
  await click(candidate);
  // Hold turned into a proposal for A03, existing A01 approval preserved.
  assert.equal(document.querySelectorAll("article").length, 3);
  assert.equal(document.querySelectorAll(".warn").length, 0);
  assert.equal(
    document.querySelector("[role=status]").textContent,
    "요청 3건 · 보류 0건 · 승인 1건",
  );
  assert.ok(document.querySelector('[aria-label="A01 승인 취소"]'));
  assert.equal(document.querySelector('[aria-label="A01 승인"]'), null);
  assert.ok(document.querySelector('[aria-label="A02 승인"]'));
  const a03 = document
    .querySelector('[aria-label="A03 승인"]')
    .closest("article");
  assert.ok(a03.textContent.includes("A03"));
  assert.equal(a03.querySelector("ins").textContent, "L");
  assert.equal(document.querySelector(".filters button").getAttribute("aria-pressed"), "true");
  await close();
});

test("save audit report downloads a text summary", async () => {
  const { w, button, click, type, upload, close } = await mount();
  const csv = readFileSync("samples/orders.csv", "utf8");
  await upload(csv);
  await type("A01 L로\n민지 L로\n준호 두 장으로");
  await click(button("변경 요청 분석"));
  await click(button("승인"));
  let blob, download, href;
  const origCreate = URL.createObjectURL;
  URL.createObjectURL = (b) => {
    blob = b;
    return "blob:audit";
  };
  w.HTMLAnchorElement.prototype.click = function () {
    download = this.download;
    href = this.href;
  };
  await click(button("감사 리포트 저장"));
  URL.createObjectURL = origCreate;
  assert.equal(download, "orderpatch-audit.txt");
  assert.equal(href, "blob:audit");
  assert.ok(blob);
  assert.match(blob.type, /^text\/plain/);
  const report = await blob.text();
  assert.ok(report.startsWith("OrderPatch 변경 감사 리포트"));
  assert.ok(report.includes("총 주문: 5건"));
  assert.ok(report.includes("승인된 변경: 1건"));
  assert.ok(report.includes("보류: 1건"));
  assert.ok(report.includes("미변경: 4건"));
  assert.ok(report.includes("[A01] 민지 · M 2장 → L 2장"));
  assert.ok(report.includes('원문 근거: "A01 L로"'));
  assert.ok(report.includes("[보류]"));
  assert.ok(report.includes('원문: "민지 L로" (후보: A01, A03)'));
  await close();
});

test("KO / EN toggle and English example load and analyze", async () => {
  const { button, click, close } = await mount();
  const ko = button("KO");
  const en = button("EN");
  assert.equal(ko.getAttribute("aria-pressed"), "true");
  assert.equal(en.getAttribute("aria-pressed"), "false");
  assert.equal(document.querySelector("h1").textContent, "주문 변경 검토");
  await click(en);
  assert.equal(ko.getAttribute("aria-pressed"), "false");
  assert.equal(en.getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelector("h1").textContent, "Review order changes");
  await click(ko);
  assert.equal(document.querySelector("h1").textContent, "주문 변경 검토");
  await click(button("Load English Example"));
  assert.equal(en.getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelector("h1").textContent, "Review order changes");
  assert.equal(
    document.querySelector("textarea").value,
    [
      "Alex change to L",
      "A01 Alex change to XL",
      "[10:42 AM] Sarah: A02 add 2",
      "A04 cancel",
    ].join("\n"),
  );
  assert.equal(
    document.querySelector(".drop strong").textContent,
    "english-example-orders.csv",
  );
  await click(button("Analyze change requests"));
  assert.equal(document.querySelectorAll("article").length, 4);
  assert.equal(document.querySelectorAll(".warn").length, 2);
  assert.equal(
    document.querySelector("[role=status]").textContent,
    "4 requests · 2 on hold · 0 approved",
  );
  assert.ok(
    document.body.textContent.includes("Duplicate name · order ID required"),
  );
  assert.ok(
    document.body.textContent.includes("Check the quantity or intent"),
  );
  assert.deepEqual(
    Array.from(document.querySelectorAll(".candidates button")).map(
      (b) => b.textContent,
    ),
    ["A01", "A02"],
  );
  assert.ok(document.querySelector('[aria-label="A01 approve"]'));
  assert.ok(document.querySelector('[aria-label="A02 approve"]'));
  assert.ok(button("Save approved CSV").disabled);
  assert.ok(button("Save audit report"));
  await close();
});

test("Freeform and automatic fallback hold an invented ID even when AI confirms the size", async (t) => {
  const { button, click, type, close } = await mount();
  t.after(close);
  await click(button("50건 실전 난장판 시연"));
  await click(document.querySelector("[role=switch]"));
  const extracted = [];
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    const input = JSON.parse(body);
    if (input.mode === "freeform") {
      extracted.push(input.rawText);
      return Response.json({ lines: ["C16 L로 변경"] });
    }
    return Response.json([{ size: "L", qty: 1 }]);
  });
  for (const [action, raw] of [
    ["AI 대화 정리 (Freeform → Nexus)", "민지 L로 변경"],
    ["변경 요청 분석", "C02 L로 변경 부탁드려요\n민지 L로 변경"],
  ]) {
    await type(raw);
    await click(button(action));
    assert.equal(extracted.at(-1), raw);
    assert.ok(!document.querySelector('[aria-label="C16 승인"]'));
    assert.match(
      document.querySelector("article.warn p")?.textContent ?? "",
      /민지 L로 변경/,
    );
    assert.deepEqual(
      Array.from(document.querySelectorAll(".ignored li"), (li) => li.textContent),
      raw.split("\n").slice(0, -1),
    );
    assert.ok(button("승인본 CSV 저장").disabled);
  }
});
