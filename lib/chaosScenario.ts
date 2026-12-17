// Single source of truth for the 50-order / 15-line chaos demo (app + benchmark).
// 50 orders, C01..C50, with two customers sharing the name "민지" (C06, C16).
export const CHAOS_CSV = [
  "order_id,name,size,qty",
  ...Array.from({ length: 50 }, (_, i) => {
    const order_id = `C${String(i + 1).padStart(2, "0")}`;
    const name =
      i === 5 || i === 15
        ? "민지"
        : `${["Alex", "Dana", "Chris", "Sam", "Pat", "Lee", "Jordan", "Taylor", "Morgan", "Riley"][i % 10]} ${String.fromCharCode(65 + Math.floor(i / 10))}`;
    const size = ["S", "M", "L", "XL"][i % 4];
    const qty = (i % 3) + 1;
    return `${order_id},${name},${size},${qty}`;
  }),
].join("\n");

// 15-line messy Korean/English messenger thread:
// 6 valid change requests + 5 risky/hold lines + 4 pure small-talk lines.
export const CHAOS_LINES = [
  "[10:01 AM] TeamLead: Hey everyone, final call for merch edits before 5pm!",
  "[10:03 AM] Alex: C01 change to XL, qty 4 please!",
  "[10:05 AM] Minji: C02 L로 변경 부탁드려요",
  "[10:06 AM] Sam: haha love the new logo design",
  "[10:07 AM] Chris: C03 두 장 추가요",
  "[10:08 AM] Jordan: C04 double it",
  "[10:09 AM] Taylor: actually C05 cancel my change, never mind",
  "[10:11 AM] Minji: 민지 L로 변경",
  "[10:12 AM] Lee: thanks for organizing this!",
  "[10:14 AM] Pat: C07 M으로 변경",
  "[10:15 AM] Kim: C08 취소할게요",
  "[10:16 AM] Dana: C09 add 1",
  "[10:17 AM] Morgan: C10 XL 3 pcs",
  "[10:18 AM] Riley: see you at the event!",
  "[10:20 AM] Han: C12 4개 빼기",
] as const;

export const CHAOS_MESSAGES = CHAOS_LINES.join("\n");

export type ChaosGroundTruthLine = {
  line: string;
  kind: "propose" | "hold" | "ignore";
  order_id?: string;
  size?: string;
  qty?: number;
};

// Independent expected outcome for each of the 15 lines.
// - propose: exactly one safe proposal with order_id/size/qty.
// - hold: must not become a proposal (duplicate name, cancel/never mind,
//   ambiguous quantity, negative result).
// - ignore: pure small talk / non-order chat.
export const CHAOS_GROUND_TRUTH: ChaosGroundTruthLine[] = [
  { line: CHAOS_LINES[0], kind: "ignore" },
  {
    line: CHAOS_LINES[1],
    kind: "propose",
    order_id: "C01",
    size: "XL",
    qty: 4,
  },
  {
    line: CHAOS_LINES[2],
    kind: "propose",
    order_id: "C02",
    size: "L",
    qty: 2,
  },
  { line: CHAOS_LINES[3], kind: "ignore" },
  {
    line: CHAOS_LINES[4],
    kind: "propose",
    order_id: "C03",
    size: "L",
    qty: 5,
  },
  { line: CHAOS_LINES[5], kind: "hold" },
  { line: CHAOS_LINES[6], kind: "hold" },
  { line: CHAOS_LINES[7], kind: "hold" },
  { line: CHAOS_LINES[8], kind: "ignore" },
  {
    line: CHAOS_LINES[9],
    kind: "propose",
    order_id: "C07",
    size: "M",
    qty: 1,
  },
  { line: CHAOS_LINES[10], kind: "hold" },
  {
    line: CHAOS_LINES[11],
    kind: "propose",
    order_id: "C09",
    size: "S",
    qty: 4,
  },
  {
    line: CHAOS_LINES[12],
    kind: "propose",
    order_id: "C10",
    size: "XL",
    qty: 3,
  },
  { line: CHAOS_LINES[13], kind: "ignore" },
  { line: CHAOS_LINES[14], kind: "hold" },
];
