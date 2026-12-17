import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOrders, toCSV } from "../lib/csv.ts";
import {
  analyze,
  applyOrders,
  attachRawSource,
  auditReport,
  crossCheck,
  resolveHold,
} from "../lib/reconcile.ts";
import { POST as extractPOST } from "../app/api/extract/route.ts";
import {
  mapChangesToTruth,
  normalizeForMatch,
} from "../lib/benchmarkMap.ts";
const header = "order_id,name,size,qty\n";
const orders = parseOrders(header + "R11,우진,M,4\nR12,혜진,L,1\nR13,혜진,S,2");
for (const msg of [
  "R11 XL 수량 변경",
  "R11 사이즈 2개",
  "R11 총 2개 더",
  "혜진 XL",
  "R11 혜진 XL",
  "R11 -3장",
  "R11 1.5장",
  "R11 XXL",
  "R11 4개 빼",
  "R11 세 장 또는 네 장",
  "R11 두 장 더 | R11 두 장 더",
  "R11 S | R11 M",
  "R11 XL 취소",
  "R11 0개",
  "R11 S로 바꾸지 마세요",
  "R11 S로 한두 장",
  "R11 XL인지 확인",
  "R11 L로 바꾸고 3개 더 빼",
])
  test("hold " + msg, () =>
    assert.deepEqual(applyOrders(orders, analyze(orders, msg), [0, 1]), orders),
  );
test("mixed change, approve, export, undo", () => {
  const c = analyze(orders, "우진 L로 바꾸고 두 장 줄여줘\nR12 두 장 추가");
  assert.deepEqual(parseOrders(toCSV(applyOrders(orders, c, [0]))), [
    { ...orders[0], size: "L", qty: 2 },
    ...orders.slice(1),
  ]);
  assert.deepEqual(applyOrders(orders, c, []), orders);
  assert.deepEqual(
    c.map((x) => x.after.qty),
    [2, 3],
  );
});
test("invalid CSV", () => {
  for (const raw of [
    "",
    "R11,우진,M,0",
    "R11,우진,S,1\nR11,다른이,M,2",
    "R11,=cmd,M,2",
    "R11,우진,XL,2,other",
  ])
    assert.throws(() => parseOrders(header + raw));
});
test("bad model response cannot approve", () => {
  const c = analyze(orders, "R11 S");
  assert.throws(() => crossCheck(c, []));
  assert.throws(() => crossCheck(c, null));
  assert.deepEqual(
    applyOrders(orders, crossCheck(c, [{ size: "L", qty: 4 }]), [0]),
    orders,
  );
});

const enOrders = parseOrders(
  "order_id,name,size,qty\n" +
    "A01,Minji,S,2\nA02,Alex,M,1\nA03,Jisoo,S,2\nA04,Dana,S,2\nA05,Dana,M,3",
);
for (const [msg, expected] of [
  ["A01 change to XL", { size: "XL", qty: 2 }],
  ["A02 size L", { size: "L", qty: 1 }],
  ["Minji -> M", { size: "M", qty: 2 }],
  ["Alex switch to S", { size: "S", qty: 1 }],
  ["A01 qty 3", { size: "S", qty: 3 }],
  ["A02 2 pcs", { size: "M", qty: 2 }],
  ["A01 add 2", { size: "S", qty: 4 }],
  ["A02 +1", { size: "M", qty: 2 }],
  ["A03 remove 1", { size: "S", qty: 1 }],
  ["A03 -1", { size: "S", qty: 1 }],
  ["A01 L 2 pcs", { size: "L", qty: 2 }],
  ["A02 XL add 1", { size: "XL", qty: 2 }],
  ["[10:42 AM] A01 change to XL", { size: "XL", qty: 2 }],
  ["[오후 3:15] A02 size L", { size: "L", qty: 1 }],
  ["10:42 A03 qty 1", { size: "S", qty: 1 }],
  ["Sarah: A01 qty 3", { size: "S", qty: 3 }],
  ["[10:42 AM] Sarah: Minji -> L", { size: "L", qty: 2 }],
])
  test("english/messenger: " + msg, () => {
    const c = analyze(enOrders, msg);
    assert.equal(c.length, 1);
    assert.equal(c[0].reason, "");
    assert.deepEqual(
      { size: c[0].after.size, qty: c[0].after.qty },
      expected,
    );
    const updated = applyOrders(enOrders, c, [0]);
    const target = updated.find((o) => o.order_id === c[0].target);
    assert.deepEqual({ size: target.size, qty: target.qty }, expected);
  });

for (const msg of [
  "A01 don't change",
  "A01 cancel",
  "A01 maybe XL",
  "A01 1 or 2",
  "A01 0 pcs",
  "A02 remove 1",
  "A01 XXL",
  "Dana -> XL",
  "Sarah: Dana XL",
])
  test("english/messenger hold: " + msg, () => {
    const c = analyze(enOrders, msg);
    assert.equal(c.length, 1);
    assert.ok(c[0].reason);
    assert.equal(c[0].after, undefined);
    assert.deepEqual(applyOrders(enOrders, c, [0]), enOrders);
  });

const extractOrigin = "http://127.0.0.1:3217";
function extractReq(body) {
  const json = JSON.stringify(body);
  const headers = new Map(
    Object.entries({
      host: "127.0.0.1:3217",
      origin: extractOrigin,
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(json)),
    }),
  );
  return {
    headers: { get: (key) => headers.get(key.toLowerCase()) ?? null },
    json: async () => JSON.parse(json),
  };
}
function mockNexus(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}
async function withNexusKey(fn) {
  const previous = process.env.ORDERPATCH_NEXUS_KEY;
  process.env.ORDERPATCH_NEXUS_KEY = "test-nexus-key";
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.ORDERPATCH_NEXUS_KEY;
    else process.env.ORDERPATCH_NEXUS_KEY = previous;
  }
}

test("extract freeform mode extracts change lines via Fireworks chat completions", async () => {
  const mock = mockNexus(async () =>
    Response.json({
      choices: [
        {
          message: {
            content:
              '```json\n{"lines":["A01 change to XL","민지 L로 변경"]}\n```',
          },
        },
      ],
    }),
  );
  try {
    await withNexusKey(async () => {
      const res = await extractPOST(
        extractReq({
          mode: "freeform",
          rawText:
            "안녕하세요! 오늘도 화이팅 ㅎㅎ\n민지 L로 변경해 주세요\nA01은 XL로 바꿔주세요 감사합니다",
          knownSizes: ["S", "M", "L", "XL"],
        }),
      );
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        lines: ["A01 change to XL", "민지 L로 변경"],
      });
      assert.equal(mock.calls.length, 1);
      assert.equal(
        mock.calls[0].url,
        "https://api.fireworks.ai/inference/v1/chat/completions",
      );
      assert.equal(mock.calls[0].init.headers["x-nexus-providers"], "fireworks");
      assert.equal(
        mock.calls[0].init.headers.Authorization,
        "Bearer test-nexus-key",
      );
      const sent = JSON.parse(mock.calls[0].init.body);
      assert.equal(sent.model, "auto");
      const prompt = JSON.stringify(sent.messages);
      assert.ok(prompt.includes("민지 L로 변경해 주세요"));
      assert.ok(!prompt.includes("order_id"));
      assert.ok(!prompt.includes("A02"));
      assert.ok(!prompt.includes("test-nexus-key"));
    });
  } finally {
    mock.restore();
  }
});

test("extract freeform mode rejects malformed or oversized model output safely", async () => {
  for (const content of [
    "not json",
    '{"lines":[1]}',
    '{"lines":["A01 change to XL"],"extra":true}',
    '{"lines":["line one\\nline two"]}',
    JSON.stringify({ lines: Array.from({ length: 31 }, (_, i) => `A01 ${i}`) }),
  ]) {
    const mock = mockNexus(async () =>
      Response.json({ choices: [{ message: { content } }] }),
    );
    try {
      await withNexusKey(async () => {
        const res = await extractPOST(
          extractReq({ mode: "freeform", rawText: "A01 change to XL" }),
        );
        assert.equal(res.status, 502);
        const body = await res.json();
        assert.equal(body.error, "AI 확인 실패");
        assert.equal(body.code, "INVALID_RESPONSE");
      });
    } finally {
      mock.restore();
    }
  }
});

test("extract freeform mode returns safe codes for missing key, bad input and timeout", async () => {
  const saved = process.env.ORDERPATCH_NEXUS_KEY;
  delete process.env.ORDERPATCH_NEXUS_KEY;
  try {
    const res = await extractPOST(
      extractReq({ mode: "freeform", rawText: "A01 change to XL" }),
    );
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, "MISSING_KEY");
  } finally {
    if (saved !== undefined) process.env.ORDERPATCH_NEXUS_KEY = saved;
  }
  const timeout = mockNexus(async () => {
    const err = new Error("The operation timed out.");
    err.name = "TimeoutError";
    throw err;
  });
  try {
    await withNexusKey(async () => {
      const res = await extractPOST(
        extractReq({ mode: "freeform", rawText: "A01 change to XL" }),
      );
      assert.equal(res.status, 504);
      assert.equal((await res.json()).code, "TIMEOUT");
      const bad = await extractPOST(
        extractReq({ mode: "freeform", rawText: "   ", extra: 1 }),
      );
      assert.equal(bad.status, 400);
      assert.equal((await bad.json()).code, "INVALID_REQUEST");
    });
  } finally {
    timeout.restore();
  }
});

test("extract legacy cross-check array request still works unchanged", async () => {
  const mock = mockNexus(async () =>
    Response.json({
      content: [{ type: "text", text: '[{"size":"XL","qty":1}]' }],
    }),
  );
  try {
    await withNexusKey(async () => {
      const res = await extractPOST(
        extractReq([{ size: "M", qty: 2, tokens: "XL 한 장" }]),
      );
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), [{ size: "XL", qty: 1 }]);
      assert.equal(
        mock.calls[0].url,
        "https://api.fireworks.ai/inference/v1/messages",
      );
      assert.equal(mock.calls[0].init.headers["x-nexus-providers"], "fireworks");
    });
  } finally {
    mock.restore();
  }
});

test("extract cross-check accepts English and Korean change expression tokens", async () => {
  const inputs = [
    { size: "S", qty: 2, tokens: "CHANGE TO XL" },
    { size: "M", qty: 1, tokens: "SIZE L" },
    { size: "S", qty: 2, tokens: "QTY 3" },
    { size: "M", qty: 1, tokens: "ADD 2" },
    { size: "S", qty: 2, tokens: "REMOVE 1" },
    { size: "S", qty: 2, tokens: "+1" },
    { size: "S", qty: 2, tokens: "-1" },
    { size: "S", qty: 2, tokens: "-> M" },
    { size: "M", qty: 2, tokens: "XL 한 장" },
  ];
  const expected = [
    { size: "XL", qty: 2 },
    { size: "L", qty: 1 },
    { size: "S", qty: 3 },
    { size: "M", qty: 3 },
    { size: "S", qty: 1 },
    { size: "S", qty: 3 },
    { size: "S", qty: 1 },
    { size: "M", qty: 2 },
    { size: "XL", qty: 1 },
  ];
  const mock = mockNexus(async () =>
    Response.json({
      content: [{ type: "text", text: JSON.stringify(expected) }],
    }),
  );
  try {
    await withNexusKey(async () => {
      const res = await extractPOST(extractReq(inputs));
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), expected);
      // Tokens produced by the local parser for English requests also pass.
      const fromAnalyze = [
        "A01 change to XL",
        "A02 size L",
        "A01 qty 3",
        "A02 add 2",
        "A03 remove 1",
        "A02 +1",
        "A03 -1",
        "Minji -> M",
      ].map((msg) => {
        const c = analyze(enOrders, msg)[0];
        assert.equal(c.reason, "");
        return { size: c.before.size, qty: c.before.qty, tokens: c.tokens };
      });
      const mock2 = mockNexus(async () =>
        Response.json({
          content: [
            {
              type: "text",
              text: JSON.stringify(fromAnalyze.map(() => ({ size: "S", qty: 1 }))),
            },
          ],
        }),
      );
      try {
        const res2 = await extractPOST(extractReq(fromAnalyze));
        assert.equal(res2.status, 200);
        // Unsupported tokens are still rejected.
        const bad = await extractPOST(
          extractReq([{ size: "S", qty: 2, tokens: "DROP TABLE" }]),
        );
        assert.equal(bad.status, 400);
        assert.equal((await bad.json()).code, "INVALID_REQUEST");
      } finally {
        mock2.restore();
      }
    });
  } finally {
    mock.restore();
  }
});

for (const msg of [
  "A01 not XL",
  "A01 no XL",
  "A01 never XL",
  "A01 without XL",
  "A01 don't change to XL",
  "A01 do not change to XL",
])
  test("english negation holds: " + msg, () => {
    const c = analyze(enOrders, msg);
    assert.equal(c.length, 1);
    assert.ok(c[0].reason);
    assert.equal(c[0].after, undefined);
    assert.deepEqual(applyOrders(enOrders, c, [0]), enOrders);
  });

for (const [msg, expected] of [
  ["A01 increase to 3", { size: "S", qty: 3 }],
  ["A01 change to 3", { size: "S", qty: 3 }],
  ["A01 set to 3", { size: "S", qty: 3 }],
  ["A01 update to 4", { size: "S", qty: 4 }],
  ["A02 increase to 2", { size: "M", qty: 2 }],
  ["A05 decrease to 1", { size: "M", qty: 1 }],
])
  test("english target quantity (never added as delta): " + msg, () => {
    const c = analyze(enOrders, msg);
    assert.equal(c.length, 1);
    assert.equal(c[0].reason, "");
    assert.deepEqual(
      { size: c[0].after.size, qty: c[0].after.qty },
      expected,
    );
    assert.notEqual(c[0].after.qty, 5);
  });

test("contradictory target quantity holds", () => {
  const c = analyze(enOrders, "A01 increase to 1");
  assert.equal(c.length, 1);
  assert.ok(c[0].reason);
  assert.equal(c[0].after, undefined);
});

const dupOrders = parseOrders(
  header + "A01,민지,M,2\nA02,준호,L,1\nA03,민지,S,3",
);
test("messenger prefix duplicate-name hold resolves when A03 is chosen", () => {
  const c = analyze(dupOrders, "[10:42 AM] Sarah: 민지 L");
  assert.equal(c.length, 1);
  assert.ok(c[0].reason);
  assert.equal(c[0].after, undefined);
  assert.deepEqual(c[0].candidates, ["A01", "A03"]);
  const resolved = resolveHold(dupOrders, c, 0, "A03");
  assert.equal(resolved.reason, "");
  assert.equal(resolved.source, "[10:42 AM] Sarah: 민지 L");
  assert.deepEqual(resolved.candidates, undefined);
  assert.deepEqual(
    {
      id: resolved.after.order_id,
      size: resolved.after.size,
      qty: resolved.after.qty,
    },
    { id: "A03", size: "L", qty: 3 },
  );
  assert.deepEqual(applyOrders(dupOrders, [resolved], [0])[2], {
    ...dupOrders[2],
    size: "L",
    qty: 3,
  });
});

test("candidate resolution cannot launder a cancelled raw source", () => {
  const normalized = analyze(dupOrders, "민지 L로 변경");
  assert.equal(normalized.length, 1);
  assert.ok(normalized[0].reason);
  assert.deepEqual(normalized[0].candidates, ["A01", "A03"]);
  // AI normalized "민지 L로 변경 취소" into "민지 L로 변경".
  const guarded = attachRawSource(normalized, "민지 L로 변경 취소");
  assert.equal(guarded[0].rawSource, "민지 L로 변경 취소");
  assert.equal(guarded[0].after, undefined);
  const resolved = resolveHold(dupOrders, guarded, 0, "A03");
  assert.equal(resolved.reason, "원문 취소·불확실 표현 감지");
  assert.equal(resolved.after, undefined);
  assert.equal(resolved.rawSource, "민지 L로 변경 취소");
  assert.deepEqual(applyOrders(dupOrders, [resolved], [0]), dupOrders);
});

const fullSizeOrders = parseOrders(
  "order_id,name,size,qty\n" +
    "A01,Minji,S,2\nA02,Alex,S,1\nA03,Jisoo,M,2\n",
);
for (const [msg, expected] of [
  ["A02 change to medium", { size: "M", qty: 1 }],
  ["A01 large", { size: "L", qty: 2 }],
  ["A01 extra large", { size: "XL", qty: 2 }],
  ["A01 x-large", { size: "XL", qty: 2 }],
  ["A03 change to small", { size: "S", qty: 2 }],
  ["A03 small", { size: "S", qty: 2 }],
])
  test("english size full name: " + msg, () => {
    const c = analyze(fullSizeOrders, msg);
    assert.equal(c.length, 1);
    assert.equal(c[0].reason, "");
    assert.deepEqual(
      { size: c[0].after.size, qty: c[0].after.qty },
      expected,
    );
  });

for (const msg of [
  "A02 double it",
  "A02 triple the order",
  "A01 add one",
  "A01 two pcs",
  "A03 change to ten",
])
  test("unsupported quantity wording reason: " + msg, () => {
    const c = analyze(fullSizeOrders, msg);
    assert.equal(c.length, 1);
    assert.equal(c[0].reason, "수량 또는 의도 확인");
    assert.equal(c[0].after, undefined);
    assert.deepEqual(applyOrders(fullSizeOrders, c, [0]), fullSizeOrders);
  });

test("freeform raw cancel/uncertain guard blocks hallucinated changes", () => {
  for (const raw of [
    "A02 never mind, cancel that",
    "A02 nvm",
    "A02 취소할게요",
    "A02 L 말고 XL",
    "A02 바꾸지 마세요",
    "A02 maybe XL",
    "A02 보류",
  ]) {
    const c = analyze(fullSizeOrders, "A02 change to XL");
    assert.equal(c[0].reason, "");
    const guarded = attachRawSource(c, raw);
    assert.equal(guarded[0].reason, "원문 취소·불확실 표현 감지");
    assert.equal(guarded[0].after, undefined);
    assert.deepEqual(applyOrders(fullSizeOrders, guarded, [0]), fullSizeOrders);
  }
});

test("freeform raw guard keeps clean source changes", () => {
  const c = analyze(fullSizeOrders, "A02 change to XL");
  const kept = attachRawSource(c, "A02 change to XL please");
  assert.equal(kept[0].reason, "");
  assert.deepEqual(
    { size: kept[0].after.size, qty: kept[0].after.qty },
    { size: "XL", qty: 1 },
  );
});

const minjiDupOrders = parseOrders(
  "order_id,name,size,qty\nC06,민지,M,3\nC16,민지,XL,1",
);
test("freeform invented order ID is held with duplicate-name candidates", () => {
  // The AI normalized the name-only "민지 L로 변경" into "C16 L로 변경",
  // inventing an explicit order ID that the source never contained.
  const c = analyze(minjiDupOrders, "C16 L로 변경");
  assert.equal(c[0].reason, "");
  assert.equal(c[0].after.order_id, "C16");
  const guarded = attachRawSource(c, "민지 L로 변경", minjiDupOrders);
  assert.equal(guarded[0].after, undefined);
  assert.equal(guarded[0].reason, "동명이인 · 주문번호 필요");
  assert.deepEqual(guarded[0].candidates, ["C06", "C16"]);
  // Original evidence is preserved verbatim.
  assert.equal(guarded[0].rawSource, "민지 L로 변경");
  assert.equal(guarded[0].source, "민지 L로 변경");
  assert.deepEqual(applyOrders(minjiDupOrders, guarded, [0]), minjiDupOrders);
  // A deliberate human choice still resolves the hold into a real proposal.
  const resolved = resolveHold(minjiDupOrders, guarded, 0, "C16");
  assert.equal(resolved.reason, "");
  assert.equal(resolved.after.order_id, "C16");
  assert.deepEqual(
    { size: resolved.after.size, qty: resolved.after.qty },
    { size: "L", qty: 1 },
  );
});

test("freeform explicit order ID in the raw source is preserved", () => {
  const c = analyze(minjiDupOrders, "C16 L로 변경");
  const kept = attachRawSource(c, "C16 L로 변경", minjiDupOrders);
  assert.equal(kept[0].reason, "");
  assert.equal(kept[0].after.order_id, "C16");
});

test("freeform unique name-only request is preserved without an order ID", () => {
  // Alex is unique in fullSizeOrders; a name-only normalized line must not be
  // mistaken for an invented ID.
  const c = analyze(fullSizeOrders, "Alex change to XL");
  assert.equal(c[0].reason, "");
  assert.equal(c[0].after.order_id, "A02");
  const kept = attachRawSource(c, "Alex change to XL", fullSizeOrders);
  assert.equal(kept[0].reason, "");
  assert.equal(kept[0].after.order_id, "A02");
});

test("ID matching is token-bound, never a substring", () => {
  const subOrders = parseOrders(
    "order_id,name,size,qty\nA1,민지,M,2\nA12,준호,S,1",
  );
  // A valid explicit "A12" request resolves to A12 (never confused with "A1").
  const c = analyze(subOrders, "A12 L로 변경");
  assert.equal(c[0].reason, "");
  assert.equal(c[0].after.order_id, "A12");
  // The raw source "A12 L로 변경" keeps the A12 proposal (no invented ID),
  // and must NOT be treated as mentioning "A1".
  const kept = attachRawSource(c, "A12 L로 변경", subOrders);
  assert.equal(kept[0].reason, "");
  assert.equal(kept[0].after.order_id, "A12");
  // A raw line for a different order ("A12") never satisfies an "A1" proposal:
  // "A1" must not match inside "A12".
  const a1 = analyze(subOrders, "A1 L로 변경");
  const guarded = attachRawSource(a1, "A12 L로 변경", subOrders);
  assert.equal(guarded[0].after, undefined);
});

test("missing or partial ID evidence blocks export even without the order sheet", () => {
  const change = analyze(minjiDupOrders, "C16 L");
  for (const raw of ["", "민지 L", "C16-A L", "C16_A L", "XC16 L", "C160 L"]) {
    const held = attachRawSource(change, raw);
    assert.equal(held[0].reason, "원문에 없는 주문번호", raw);
    assert.deepEqual(applyOrders(minjiDupOrders, held, [0]), minjiDupOrders);
  }
  const [valid] = attachRawSource(change, "C16->L\nC16-A 취소");
  assert.equal(valid.after?.order_id, "C16");
});

test("quantities and timestamps cannot supply a missing numeric order ID", () => {
  const rows = parseOrders("order_id,name,size,qty\n3,민지,XL,1\n4,민지,M,3");
  const change = analyze(rows, "3 L");
  for (const raw of ["민지 L 3장", "민지 L qty 3", "[3:15 PM] Kim: 민지 L"]) {
    const [held] = attachRawSource(change, raw, rows);
    assert.equal(held.after, undefined, raw);
  }
  const [valid] = attachRawSource(change, "[3:15 PM] Kim: 3 L", rows);
  assert.equal(valid.after?.order_id, "3");
});

test("legacy 4-column CSV export stays byte-identical", () => {
  const legacyOut = toCSV(orders);
  assert.equal(legacyOut.charCodeAt(0), 0xfeff);
  assert.equal(
    legacyOut.slice(1),
    "order_id,name,size,qty\r\nR11,우진,M,4\r\nR12,혜진,L,1\r\nR13,혜진,S,2",
  );
  assert.deepEqual(
    parseOrders("order_id,name,size,qty\nR11,우진,M,4"),
    [{ order_id: "R11", name: "우진", size: "M", qty: 4 }],
  );
});

test("English alias headers with extra columns round-trip verbatim", () => {
  const csv =
    "id,customer,item,color,size,quantity\n" +
    "A01,Minji,Hoodie,Black,S,2\n" +
    "A02,Alex,Cap,White,M,1";
  const aliasOrders = parseOrders(csv);
  assert.deepEqual(
    aliasOrders.map((o) => ({
      order_id: o.order_id,
      name: o.name,
      size: o.size,
      qty: o.qty,
      extra: o.extra,
    })),
    [
      {
        order_id: "A01",
        name: "Minji",
        size: "S",
        qty: 2,
        extra: { item: "Hoodie", color: "Black" },
      },
      {
        order_id: "A02",
        name: "Alex",
        size: "M",
        qty: 1,
        extra: { item: "Cap", color: "White" },
      },
    ],
  );
  const c = analyze(aliasOrders, "A01 change to XL");
  assert.equal(c[0].reason, "");
  const updated = applyOrders(aliasOrders, c, [0]);
  const out = toCSV(updated);
  assert.equal(out.charCodeAt(0), 0xfeff);
  assert.equal(
    out.slice(1),
    "id,customer,item,color,size,quantity\r\n" +
      "A01,Minji,Hoodie,Black,XL,2\r\n" +
      "A02,Alex,Cap,White,M,1",
  );
  // Re-parsing the exported file yields the same rows, extras included.
  assert.deepEqual(parseOrders(out), updated);
});

test("Korean headers parse and export with extra columns intact", () => {
  const koOrders = parseOrders(
    "주문번호,이름,색상,사이즈,수량\nK01,민지,블랙,L,2\nK02,준호,화이트,M,1",
  );
  assert.deepEqual(
    koOrders.map((o) => ({ ...o })),
    [
      {
        order_id: "K01",
        name: "민지",
        size: "L",
        qty: 2,
        extra: { 색상: "블랙" },
        columns: ["주문번호", "이름", "색상", "사이즈", "수량"],
      },
      {
        order_id: "K02",
        name: "준호",
        size: "M",
        qty: 1,
        extra: { 색상: "화이트" },
        columns: ["주문번호", "이름", "색상", "사이즈", "수량"],
      },
    ],
  );
  const c = analyze(koOrders, "K01 XL로 변경");
  assert.equal(c[0].reason, "");
  const updated = applyOrders(koOrders, c, [0]);
  const out = toCSV(updated);
  assert.equal(out.charCodeAt(0), 0xfeff);
  assert.equal(
    out.slice(1),
    "주문번호,이름,색상,사이즈,수량\r\n" +
      "K01,민지,블랙,XL,2\r\n" +
      "K02,준호,화이트,M,1",
  );
  assert.deepEqual(parseOrders(out), updated);
});

test("extra column values with commas and quotes survive round-trip", () => {
  const rows = parseOrders(
    'order_id,name,size,qty,비고,email\n' +
      'A01,Minji,S,2,"선물, 포장",minji@example.com\n' +
      'A02,Alex,M,1,"he said ""hi""",alex@example.com',
  );
  assert.equal(rows[0].extra["비고"], "선물, 포장");
  assert.equal(rows[1].extra["비고"], 'he said "hi"');
  assert.deepEqual(parseOrders(toCSV(rows)), rows);
});

test("missing or ambiguous core columns are rejected like before", () => {
  for (const raw of [
    "order_id,name,size\nA01,Minji,S",
    "id,customer,size\nA01,Minji,S",
    "주문번호,이름,사이즈\nA01,민지,S",
    "id,order_id,name,size,qty\nA01,A01,Minji,S,2",
    "order_id,name,size,qty,color\nA01,Minji,S,2,Black,extra",
    "order_id,,name,size,qty\nA01,x,Minji,S,2",
  ])
    assert.throws(() => parseOrders(raw));
});

const extendedOrders = parseOrders(
  "order_id,name,size,qty\n" +
    "E01,Minji,xs,2\nE02,Alex,XXL,1\nE03,Jisoo,2xl,3\nE04,Dana,3XL,1\nE05,Soo,S,1\n",
);
test("extended sizes in the uploaded CSV allow XS/XXL/2XL/3XL changes", () => {
  assert.deepEqual(
    extendedOrders.map((o) => o.size),
    ["XS", "XXL", "2XL", "3XL", "S"],
  );
  for (const [msg, expected] of [
    ["E05 change to XS", { size: "XS", qty: 1 }],
    ["E05 XXL", { size: "XXL", qty: 1 }],
    ["E05 2XL", { size: "2XL", qty: 1 }],
    ["E05 3XL", { size: "3XL", qty: 1 }],
    ["E01 qty 4", { size: "XS", qty: 4 }],
  ]) {
    const c = analyze(extendedOrders, msg);
    assert.equal(c.length, 1);
    assert.equal(c[0].reason, "");
    assert.deepEqual({ size: c[0].after.size, qty: c[0].after.qty }, expected);
    const updated = applyOrders(extendedOrders, c, [0]);
    const target = updated.find((o) => o.order_id === c[0].target);
    assert.deepEqual({ size: target.size, qty: target.qty }, expected);
  }
});

test("extended sizes absent from the CSV are still held", () => {
  for (const msg of ["A01 XXL", "A01 2XL", "A01 XS", "A01 3XL"]) {
    const c = analyze(enOrders, msg);
    assert.equal(c.length, 1);
    assert.equal(c[0].reason, "사이즈 확인 필요");
    assert.equal(c[0].after, undefined);
    assert.deepEqual(applyOrders(enOrders, c, [0]), enOrders);
  }
});

test("audit report records the ignored non-order line count", () => {
  const c = analyze(enOrders, "A01 change to XL");
  const report = auditReport(enOrders, c, [0], 3);
  assert.ok(report.includes("무시된 잡담/비주문 줄: 3건"));
});

test("same-order cancel request keeps the resolved candidate on hold", () => {
  const c = analyze(dupOrders, "민지 L로 변경\nA03 취소");
  assert.equal(c.length, 2);
  assert.ok(c[0].reason);
  assert.deepEqual(c[0].candidates, ["A01", "A03"]);
  assert.ok(c[1].reason);
  assert.equal(c[1].target, "A03");
  // Choosing the A03 candidate must NOT turn the duplicate-name hold into an
  // approvable proposal while a same-order cancellation request exists.
  const resolved = resolveHold(dupOrders, c, 0, "A03");
  assert.equal(resolved.reason, "동일 주문에 요청이 여러 건");
  assert.equal(resolved.after, undefined);
  assert.equal(resolved.source, "민지 L로 변경");
  const merged = c.map((x, i) => (i === 0 ? resolved : x));
  assert.deepEqual(applyOrders(dupOrders, merged, [0, 1]), dupOrders);
});

test("attachRawSource collects every matching line and blocks a follow-up cancel", () => {
  const c = analyze(dupOrders, "A03 XL");
  assert.equal(c.length, 1);
  assert.equal(c[0].reason, "");
  // The AI only extracted "A03 XL", but the pasted thread also contains a
  // follow-up "A03 취소" line for the same order: it must be collected and held.
  const guarded = attachRawSource(c, "A03 XL\nA03 취소");
  assert.equal(guarded[0].rawSource, "A03 XL\nA03 취소");
  assert.equal(guarded[0].reason, "원문 취소·불확실 표현 감지");
  assert.equal(guarded[0].after, undefined);
  assert.deepEqual(applyOrders(dupOrders, guarded, [0]), dupOrders);
});

test("variant wording maps to the same truth line without double counting", () => {
  // Slightly reworded freeform output still holds as a duplicate-name request.
  const variant = analyze(dupOrders, "민지 L로 변경해 주세요");
  assert.equal(variant.length, 1);
  assert.ok(variant[0].reason);
  assert.deepEqual(variant[0].candidates, ["A01", "A03"]);
  assert.equal(
    normalizeForMatch("민지 L로 변경해 주세요"),
    normalizeForMatch("[10:11 AM] Minji: 민지 L로 변경"),
  );
  // The benchmark's normalized matcher ties the variant to the same truth line.
  const truth = [
    { line: "[10:11 AM] Minji: 민지 L로 변경", kind: "hold" },
    {
      line: "[10:03 AM] Alex: C01 change to XL, qty 4 please!",
      kind: "propose",
      order_id: "C01",
      size: "XL",
      qty: 4,
    },
  ];
  assert.deepEqual(mapChangesToTruth(variant, truth).map((m) => m.index), [0]);
  // A duplicate extraction of the same line never reuses the truth index, so
  // the benchmark cannot count one ground-truth line twice.
  assert.deepEqual(
    mapChangesToTruth([...variant, { ...variant[0] }], truth).map(
      (m) => m.index,
    ),
    [0, -1],
  );
  // The hold itself still resolves normally when no same-order conflict exists.
  const resolved = resolveHold(dupOrders, variant, 0, "A03");
  assert.equal(resolved.reason, "");
  assert.equal(resolved.after.order_id, "A03");
  assert.deepEqual(
    { size: resolved.after.size, qty: resolved.after.qty },
    { size: "L", qty: 3 },
  );
});
