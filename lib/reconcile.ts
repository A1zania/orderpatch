import type { Order } from "./csv.ts";
import { matchOrder } from "./matchOrder.ts";

// Adapted from the Nexus-generated counter and direction classifier.
const native: Record<string, number> = {
  하나: 1,
  한: 1,
  두: 2,
  세: 3,
  네: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
  열: 10,
};
// Base sizes are always understood; extended sizes (XS/XXL/2XL/3XL) are
// recognized only when the uploaded order CSV actually contains them.
const BASE_SIZE_WORDS: Record<string, Order["size"]> = {
  스몰: "S",
  미디엄: "M",
  라지: "L",
  엑스라지: "XL",
  S: "S",
  M: "M",
  L: "L",
  XL: "XL",
};
const EXTENDED_SIZES: Order["size"][] = ["XS", "XXL", "2XL", "3XL"];
// English quantity expressions the deterministic engine deliberately refuses
// to guess at (ambiguous multipliers or spelled-out numbers).
const UNSUPPORTED_QTY_WORDS = new Set([
  "double",
  "doubles",
  "triple",
  "triples",
  "quadruple",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
]);
// English words accepted around a change request (ignored when finding sizes).
const ENG_WORDS = new Set(
  (
    "change changes switch to size qty quantity pcs pc piece pieces add adds " +
    "remove removes more less extra increase decrease reduce subtract minus plus " +
    "set update please from into as for and the a an by of it this that with " +
    "want need order hi hello thanks thank okay ok yes actually instead but only " +
    "just confirm new total count item items number now also then can could would " +
    "you your i my me is be should will lets let do not no dont cant wont " +
    "cancel cancelled maybe perhaps unsure never mind sure nvm"
  ).split(" "),
);
function startsWithEntity(text: string, value: string): boolean {
  if (!value || !text.startsWith(value)) return false;
  if (text.length === value.length) return true;
  if (text.startsWith(value + "->")) return true;
  return /[\s:,>→]/.test(text[value.length]);
}
// Strips messenger timestamps ("[10:42 AM] ", "[오후 3:15] ", "10:42 ")
// and sender prefixes ("Sarah: ") before order matching.
function preprocess(line: string, orders: Order[]): string {
  let s = line.replace(/[’‘]/g, "'").trim();
  for (let i = 0; i < 5; i++) {
    const before = s;
    s = s
      .replace(
        /^\[\s*(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]\.?M\.?)?|(?:오전|오후)\s*\d{1,2}:\d{2}(?::\d{2})?)\s*\]\s*/i,
        "",
      )
      .replace(
        /^(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]\.?M\.?)?|(?:오전|오후)\s*\d{1,2}:\d{2}(?::\d{2})?)\s+/i,
        "",
      )
      .trim();
    const m = /^([A-Za-z가-힣][A-Za-z가-힣0-9 ._-]{0,30})\s*:\s*(.+)$/.exec(s);
    if (m) {
      const prefix = m[1].trim();
      const remainder = m[2].trim();
      const isEntity = orders.some(
        (o) => o.order_id === prefix || o.name === prefix,
      );
      const remainderHasId = orders.some((o) =>
        startsWithEntity(remainder, o.order_id),
      );
      if (!isEntity || remainderHasId) s = remainder;
    }
    if (s === before) break;
  }
  return s;
}
export type Change = {
  source: string;
  reason: string;
  before?: Order;
  after?: Order;
  tokens?: string;
  target?: string;
  candidates?: string[];
  rawSource?: string;
};
export function analyze(orders: Order[], text: string): Change[] {
  const sizes: Record<string, Order["size"]> = { ...BASE_SIZE_WORDS };
  for (const s of EXTENDED_SIZES)
    if (orders.some((o) => o.size === s)) sizes[s] = s;
  const changes = text
    .split(/[\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((source): Change => {
      const hold = (
        reason: string,
        target?: string,
        candidates?: string[],
      ): Change => ({
        source,
        reason,
        target,
        ...(candidates ? { candidates } : {}),
      });
      let rest = preprocess(source, orders);
      const id = orders.find((o) => startsWithEntity(rest, o.order_id))?.order_id;
      if (id)
        rest = rest
          .slice(id.length)
          .replace(/^(?:[\s:,–—>→]|-(?!\d))+/, "")
          .trim();
      const name = orders.find((o) => startsWithEntity(rest, o.name))?.name;
      if (name)
        rest = rest
          .slice(name.length)
          .replace(/^(?:[\s:,–—>→]|-(?!\d))+/, "")
          .trim();
      const key = matchOrder(orders, { order_id: id, name });
      if (!key)
        return hold(
          id
            ? "이름과 주문번호 불일치"
            : name
              ? "동명이인 · 주문번호 필요"
              : "주문번호 또는 이름 확인",
          id,
          !id && name
            ? orders.filter((o) => o.name === name).map((o) => o.order_id)
            : undefined,
        );
      const before = orders.find((o) => o.order_id === key)!;
      const fail = (msg: string) => hold(msg, key);
      const simplified = rest
        .replace(/->|=>|→/g, " ")
        .replace(/\bextra[\s-]+large\b/gi, " XL ")
        .replace(/\bx[\s-]?large\b/gi, " XL ")
        .replace(/\bsmall\b/gi, " S ")
        .replace(/\bmedium\b/gi, " M ")
        .replace(/\blarge\b/gi, " L ")
        .replace(/엑스라지|스몰|미디엄|라지/g, (s) => sizes[s])
        .toUpperCase();
      const rawWords = simplified.replace(/'/g, "").match(/[A-Z0-9]+/g) ?? [];
      // "double it", "triple", "add one", "two pcs" are unsupported quantity
      // expressions, not size problems: report the accurate reason.
      if (
        rawWords.some((w) => UNSUPPORTED_QTY_WORDS.has(w.toLowerCase()))
      )
        return fail("수량 또는 의도 확인");
      if (
        (/\d+X+L\b/.test(simplified) && !rawWords.some((w) => sizes[w])) ||
        rawWords.some(
          (w) =>
            !sizes[w] &&
            !ENG_WORDS.has(w.toLowerCase()) &&
            !/^\d+$/.test(w),
        )
      )
        return fail("사이즈 확인 필요");
      const found = rawWords.filter((w) => sizes[w]);
      const size = found.at(-1);
      if (
        found.length > 2 ||
        (found.length === 2 &&
          (!/(대신|에서)/.test(simplified) || found[0] !== before.size))
      )
        return fail("사이즈 확인 필요");
      const nums = [
        ...simplified.matchAll(
          /\d+(?!XL)|하나|(?:다섯|여섯|일곱|여덟|아홉|열|한|두|세|네)(?=\s*(?:장|개|벌))/g,
        ),
      ];
      const signed = /(?:^|\s)([+-])\s*(\d+)(?=\s|$)/.exec(rest);
      const sign = signed ? (signed[1] === "+" ? 1 : -1) : 0;
      // Size phrases such as "extra large" must not leak "extra" into the
      // quantity direction signals.
      const signRest = rest
        .replace(/\bextra[\s-]+large\b/gi, " ")
        .replace(/\bx[\s-]+large\b/gi, " ")
        .replace(/\bx[\s-]?large\b/gi, " ")
        .replace(/\b(?:small|medium|large)\b/gi, " ");
      const plus =
        /더|추가|늘려/.test(signRest) ||
        /\b(?:add|adds|more|extra|increase|plus)\b/i.test(signRest) ||
        sign === 1;
      const minus =
        /빼|줄여|감소/.test(signRest) ||
        /\b(?:remove|removes|less|reduce|decrease|subtract|minus|fewer)\b/i.test(
          signRest,
        ) ||
        sign === -1;
      // "increase to 3", "change to 3", "set to 3" state an absolute target
      // quantity, not a delta to add on top of the current quantity.
      const toMatch =
        /\bto\s+(\d{1,4})\b|(?:->|=>|→)\s*(\d{1,4})\b/i.exec(rest);
      const toTarget = toMatch ? Number(toMatch[1] ?? toMatch[2]) : null;
      const absolute = toTarget !== null;
      if (
        ((/수량|장|벌|개/.test(rest) ||
          /\b(?:qty|quantity|pcs?|pieces?|count)\b/i.test(rest)) &&
          !nums.length) ||
        ((/사이즈/.test(rest) || /\bsize\b/i.test(rest)) && !size) ||
        (/총/.test(rest) && (plus || minus)) ||
        /한두|두세|세네|네다섯/.test(rest)
      )
        return fail("불완전한 변경 요청");
      const amount = nums[0]?.[0];
      const n = absolute
        ? toTarget!
        : amount
          ? (native[amount] ?? Number(amount))
          : 0;
      // Any negation or hedge must hold: never turn "not XL" into a proposal.
      const riskyEnglish =
        /\b(?:don'?t|do not|does not|did not|won'?t|cannot|can'?t|shouldn'?t|not|no|never|never\s+mind|nvm|without|no change|cancel(?:led|lation)?|maybe|perhaps|unsure|not sure|either|or)\b/i.test(
          rest,
        );
      const signless = rest
        .replace(/\b(?:x|extra)-large\b/gi, " XL ")
        .replace(/(^|\s)[+-]\s*\d+(?=\s|$)/g, " ");
      if (
        nums.length > 1 ||
        (plus && minus) ||
        (!n && (amount || plus || minus)) ||
        (absolute &&
          ((plus && !minus && toTarget! < before.qty) ||
            (minus && !plus && toTarget! > before.qty))) ||
        riskyEnglish ||
        /[-+~\/]|\d[.,]\d|아니|또는|말고|고민|취소|취급|않|[?]|모르|한두|두세|세네/.test(
          signless,
        )
      )
        return fail("수량 또는 의도 확인");
      const residue = simplified
        .replace(/(^|\s)[+-]\s*\d+(?=\s|$)/g, " ")
        .replace(
          /사이즈|수량|변경|바꾸고|바꿔|부탁|주세요|주셔요|수정|합니다|할게요|으로|에서|대신|장|벌|개|만|총|추가|더|늘려|빼|줄여|감소|로|요|줘|주세요|해|하나|다섯|여섯|일곱|여덟|아홉|열|한|두|세|네|[A-Z0-9\s.,!]/g,
          "",
        );
      if (residue || (!size && !amount)) return fail("지원하지 않는 표현");
      const qty = absolute
        ? toTarget!
        : !amount
          ? before.qty
          : plus
            ? before.qty + n
            : minus
              ? before.qty - n
              : n;
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > 9999)
        return fail("수량 범위 초과");
      const after = { ...before, size: size ? sizes[size] : before.size, qty };
      if (after.size === before.size && after.qty === before.qty)
        return fail("변경 사항 없음");
      const tokens = simplified
        .match(
          /(?:\d+XL|[A-Z]+)|\d+|하나|다섯|여섯|일곱|여덟|아홉|열|한|두|세|네|장|벌|개|총|대신|에서|추가|더|늘려|빼|줄여|감소/g,
        )
        ?.join(" ");
      return { source, reason: "", before, after, target: key, tokens };
    });
  return changes.map((c) =>
    c.target &&
    changes.some(
      (x) =>
        x !== c &&
        (x.target === c.target ||
          x.after?.order_id === c.target ||
          mentionsOrderId(x.source, c.target!) ||
          mentionsOrderId(x.rawSource, c.target!)),
    )
      ? {
          source: c.source,
          ...(c.rawSource ? { rawSource: c.rawSource } : {}),
          reason: "동일 주문에 요청이 여러 건",
        }
      : c,
  );
}
export function applyOrders(
  orders: Order[],
  changes: Change[],
  approved: number[],
) {
  return orders.map(
    (o) =>
      changes.find(
        (c, i) =>
          approved.includes(i) && !c.reason && c.after?.order_id === o.order_id,
      )?.after ?? o,
  );
}
// True when a request line itself points at this order ID (token boundary), so
// held cancellation lines like "A03 취소" count as same-order conflicts even
// though the deterministic engine never produced a proposal ("after") for them.
export function mentionsOrderId(
  text: string | undefined,
  id: string,
): boolean {
  if (!id || !text?.includes(id)) return false;
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[^A-Za-z0-9_-])${escaped}(?=->|[^A-Za-z0-9_-]|$)`,
  ).test(text);
}
// Re-runs a held (ambiguous name) request against a chosen candidate order ID,
// leaving every other change and approval untouched.
export function resolveHold(
  orders: Order[],
  changes: Change[],
  index: number,
  orderId: string,
): Change {
  const change = changes[index];
  if (!change || !orders.some((o) => o.order_id === orderId)) return change;
  // Strip messenger timestamps/sender prefixes before prepending the chosen ID
  // so "[10:42 AM] Sarah: 민지 L" resolves to "A03 민지 L" cleanly.
  const cleaned = preprocess(change.source, orders);
  const [resolved] = analyze(orders, `${orderId} ${cleaned}`);
  if (!resolved?.after) return change;
  // Any other request for the same order must keep this hold in place —
  // including held/cancelled requests that never produced a proposal
  // ("A03 취소"): resolving a duplicate-name candidate can never turn that
  // same-order conflict into an approvable proposal.
  const sameOrderConflict = (c: Change) =>
    c.after?.order_id === orderId ||
    c.target === orderId ||
    mentionsOrderId(c.source, orderId) ||
    mentionsOrderId(c.rawSource, orderId);
  if (changes.some((c, i) => i !== index && sameOrderConflict(c)))
    return {
      source: change.source,
      ...(change.rawSource ? { rawSource: change.rawSource } : {}),
      reason: "동일 주문에 요청이 여러 건",
    };
  const result: Change = {
    ...resolved,
    source: change.source,
    ...(change.rawSource ? { rawSource: change.rawSource } : {}),
  };
  // Re-run the raw-source safety net: resolving a duplicate-name candidate must
  // never launder a cancelled/uncertain original message into an approvable
  // proposal just because the AI-normalized line looks clean.
  return change.rawSource ? guardRawSource([result])[0] : result;
}
export function auditReport(
  orders: Order[],
  changes: Change[],
  approved: number[],
  ignoredNonOrderLines = 0,
): string {
  const updated = applyOrders(orders, changes, approved);
  const changedCount = updated.filter(
    (o, i) => o.size !== orders[i].size || o.qty !== orders[i].qty,
  ).length;
  const approvedChanges = changes.filter(
    (c, i) => approved.includes(i) && !c.reason && c.after,
  );
  const held = changes.filter((c) => !c.after);
  const lines: string[] = [
    "OrderPatch 변경 감사 리포트",
    "생성 시각: " + new Date().toISOString(),
    "",
    "총 주문: " + orders.length + "건",
    "승인된 변경: " + approvedChanges.length + "건",
    "보류: " + held.length + "건",
    "미변경: " + (orders.length - changedCount) + "건",
    "무시된 잡담/비주문 줄: " + ignoredNonOrderLines + "건",
    "",
    "[승인된 변경]",
  ];
  if (!approvedChanges.length) lines.push("(없음)");
  approvedChanges.forEach((c, n) => {
    const before = c.before!;
    const after = c.after!;
    lines.push(
      n +
        1 +
        ". [" +
        after.order_id +
        "] " +
        after.name +
        " · " +
        before.size +
        " " +
        before.qty +
        "장 → " +
        after.size +
        " " +
        after.qty +
        "장",
    );
    lines.push('   원문 근거: "' + (c.rawSource ?? c.source) + '"');
  });
  lines.push("", "[보류]");
  if (!held.length) lines.push("(없음)");
  held.forEach((c, n) => {
    lines.push(
      n +
        1 +
        ". " +
        c.reason +
        ' · 원문: "' +
        (c.rawSource ?? c.source) +
        '"' +
        (c.candidates?.length ? " (후보: " + c.candidates.join(", ") + ")" : ""),
    );
  });
  lines.push(
    "",
    "미변경 건수: " +
      (orders.length - changedCount) +
      "건 / 전체 " +
      orders.length +
      "건",
  );
  return lines.join("\n") + "\n";
}
export function crossCheck(changes: Change[], answers: unknown): Change[] {
  const valid = changes.filter((c) => c.after);
  if (!Array.isArray(answers) || answers.length !== valid.length)
    throw Error("AI 응답 수 불일치");
  let j = 0;
  return changes.map((c) => {
    if (!c.after) return c;
    const answer = answers[j++];
    return answer?.size === c.after.size && answer?.qty === c.after.qty
      ? c
      : {
          source: c.source,
          ...(c.rawSource ? { rawSource: c.rawSource } : {}),
          reason: "AI와 규칙 분석 불일치",
        };
  });
}
// Freeform hallucination guard: if the original message behind an LLM-extracted
// line carries cancellation, negation or uncertainty, the deterministic engine
// always holds it — the model never gets to turn "never mind" into a change.
const RISKY_RAW_EN =
  /\b(?:cancel(?:led|s|lation)?|never\s+mind|nvm|don['’]?t|do\s+not|does\s+not|did\s+not|not|maybe|perhaps|unsure|cannot|can['’]?t|won['’]?t)\b/i;
const RISKY_RAW_KO = /취소|말고|바꾸지|보류/;
function riskyRawSource(text: string): boolean {
  return RISKY_RAW_EN.test(text) || RISKY_RAW_KO.test(text);
}
// True when the AI-normalized line introduces an explicit order ID that the
// original pasted message never contained (raw "민지 L로 변경" normalized to
// "C16 L로 변경"): the model guessed a disambiguation it was not given.
function inventedOrderId(
  source: string,
  rawLines: string[],
  order: Order,
): boolean {
  const id = order.order_id;
  // A unique name or a deliberate candidate selection can resolve to an ID
  // without the model ever having written it.
  if (!startsWithEntity(preprocess(source, [order]), id)) return false;
  // A quantity, time or size token is not evidence of an order number.
  const ambiguous = /^(?:\d+|XS|S|M|L|XL|XXL|[23]XL)$/i.test(id);
  return !rawLines.some((line) =>
    ambiguous
      ? startsWithEntity(preprocess(line, [order]), id)
      : mentionsOrderId(line, id),
  );
}
export function guardRawSource(changes: Change[], orders?: Order[]): Change[] {
  return changes.map((c) => {
    if (!c.after || c.rawSource === undefined) return c;
    const lines = c.rawSource
      .split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const id = c.after.order_id;
    const name = c.after.name;
    // For a whole-thread fallback, only inspect lines that mention this order.
    // IDs match at token boundaries so "C1" never claims a "C16" line.
    const relevant = lines.filter(
      (l) => mentionsOrderId(l, id) || (!!name && l.includes(name)),
    );
    const text = relevant.length
      ? relevant.join("\n")
      : lines.length === 1
        ? lines[0]
        : "";
    if (text && riskyRawSource(text))
      return {
        source: c.source,
        rawSource: c.rawSource,
        reason: "원문 취소·불확실 표현 감지",
        ...(c.target ? { target: c.target } : {}),
      };
    if (!inventedOrderId(c.source, lines, c.after)) return c;
    // Recover candidates from a single original request, never from an
    // unrelated duplicate-name hold in a whole-thread fallback.
    if (orders && lines.length === 1) {
      const [hold] = analyze(orders, lines[0]);
      if (hold?.candidates?.includes(id))
        return { ...hold, rawSource: c.rawSource };
    }
    return {
      source: c.source,
      rawSource: c.rawSource,
      reason: "원문에 없는 주문번호",
    };
  });
}
// Keeps the user's original pasted line(s) as audit evidence after Freeform
// normalization instead of replacing them with the AI-rewritten line, then runs
// the deterministic raw-source guard over the result. When several pasted lines
// match the same order (by order_id or name), every one of them is collected —
// so a follow-up cancellation line ("A03 XL\nA03 취소") can never be dropped
// just because the AI only extracted the first line.
export function attachRawSource(
  changes: Change[],
  raw: string,
  orders?: Order[],
): Change[] {
  const lines = raw
    .split(/[\n|]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const mapped = changes.map((c) => {
    const id = c.after?.order_id ?? c.target;
    const name = c.after?.name ?? c.before?.name;
    // IDs match at token boundaries so "C1" never claims a "C16" line.
    const matched = lines.filter(
      (line) =>
        (!!id && mentionsOrderId(line, id)) ||
        (!!name && line.includes(name)),
    );
    const hit = matched.length ? matched.join("\n") : raw.trim();
    return { ...c, rawSource: hit };
  });
  return guardRawSource(mapped, orders);
}
