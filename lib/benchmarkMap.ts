// Shared truth-mapping for the ablation benchmark (tools/benchmark.mjs) and its
// regression tests. AI-normalized lines rarely match the original thread byte
// for byte ("민지 L로 변경해 주세요" vs "[10:11 AM] Minji: 민지 L로 변경"), so
// mapping falls back through: exact line → normalized/compact text → raw
// substring → order ID. Each truth line is used at most once, so a slightly
// reworded line still maps to its ground-truth entry and one line can never be
// counted twice.
export type TruthLine = {
  line: string;
  kind: "propose" | "hold" | "ignore";
  order_id?: string;
  size?: string;
  qty?: number;
};
type MappableChange = {
  source?: string;
  rawSource?: string;
  target?: string;
  after?: { order_id?: string } | null;
};

export function normalizeForMatch(text: unknown): string {
  if (typeof text !== "string") return "";
  let s = text.trim();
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
      .replace(/^[A-Za-z가-힣][A-Za-z가-힣0-9 ._-]{0,30}\s*:\s*/, "")
      .trim();
    if (s === before) break;
  }
  s = s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Strip trailing politeness so "변경해 주세요", "부탁드려요" and "please"
  // normalize to the same request as the bare wording.
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s
      .replace(
        /(?:해\s*주세요|해주세요|주세요|부탁드려요|부탁드립니다|부탁해요|부탁|please|pls)$/u,
        "",
      )
      .trim();
    if (s === before) break;
  }
  return s;
}

function extractOrderId(texts: string[]): string | undefined {
  // Never mine an ID out of a multi-line raw source (a whole-thread fallback):
  // it would point at some other order's line.
  for (const text of texts) {
    if (/\r|\n/.test(text)) continue;
    const m = /\b([A-Za-z]\d{2,})\b/.exec(text);
    if (m) return m[1].toUpperCase();
  }
  return undefined;
}

export function mapChangesToTruth<T extends MappableChange>(
  changes: T[],
  truth: TruthLine[],
): { change: T; index: number }[] {
  const normTruth = truth.map((t) => normalizeForMatch(t.line));
  const compactTruth = normTruth.map((t) => t.replace(/\s+/g, ""));
  const used = new Set<number>();
  return changes.map((change) => {
    const texts = [change.rawSource, change.source].filter(
      (t): t is string => typeof t === "string" && t.trim().length > 0,
    );
    let index = -1;
    // 1. Exact original line (rawSource keeps the pasted line verbatim).
    for (const text of texts) {
      index = truth.findIndex((t, i) => !used.has(i) && t.line === text);
      if (index >= 0) break;
    }
    // 2. Normalized match: messenger prefixes, punctuation, spacing and
    // politeness differences all collapse ("민지 L로 변경해 주세요" ≡
    // "[10:11 AM] Minji: 민지 L로 변경").
    if (index < 0) {
      for (const text of texts) {
        const normalized = normalizeForMatch(text);
        if (!normalized) continue;
        const compact = normalized.replace(/\s+/g, "");
        index = truth.findIndex(
          (_, i) =>
            !used.has(i) &&
            (normTruth[i] === normalized ||
              compactTruth[i] === compact ||
              normTruth[i].includes(normalized) ||
              compactTruth[i].includes(compact)),
        );
        if (index >= 0) break;
      }
    }
    // 3. Raw substring containment (legacy behavior).
    if (index < 0) {
      for (const text of texts) {
        index = truth.findIndex(
          (t, i) => !used.has(i) && t.line.includes(text),
        );
        if (index >= 0) break;
      }
    }
    // 4. Order ID: the proposal target, the held target, or the ID mentioned
    // in a single-line source ties the change to its ground-truth entry.
    if (index < 0) {
      const orderId =
        change.after?.order_id?.toUpperCase() ??
        change.target?.toUpperCase() ??
        extractOrderId(texts);
      if (orderId) {
        index = truth.findIndex(
          (t, i) =>
            !used.has(i) &&
            (t.order_id?.toUpperCase() === orderId ||
              compactTruth[i].includes(orderId.toLowerCase())),
        );
      }
    }
    if (index >= 0) used.add(index);
    return { change, index };
  });
}
