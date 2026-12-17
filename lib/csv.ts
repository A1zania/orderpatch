import Papa from "papaparse";
import { z } from "zod";
// Base sizes are always accepted; extended sizes become valid only when the
// uploaded order CSV actually contains them (see lib/reconcile.ts).
export const BASE_SIZES = ["S", "M", "L", "XL"] as const;
export const EXTENDED_SIZES = ["XS", "XXL", "2XL", "3XL"] as const;
export const ALL_SIZES = [...BASE_SIZES, ...EXTENDED_SIZES] as const;
const sizeSchema = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
  z.enum(ALL_SIZES),
);
const row = z.object({
  order_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$|^\d{1,12}$/),
  name: z
    .string()
    .trim()
    .regex(/^[가-힣A-Za-z][가-힣A-Za-z .'-]{0,39}$/),
  size: sizeSchema,
  qty: z
    .string()
    .regex(/^[1-9]\d{0,3}$/)
    .transform(Number),
});
type CoreField = "order_id" | "name" | "size" | "qty";
const CORE_COLUMNS = ["order_id", "name", "size", "qty"] as const;
// Korean/English header aliases (case/space/underscore/hyphen insensitive).
const HEADER_ALIASES: Record<CoreField, string[]> = {
  order_id: ["order_id", "id", "order", "orderno", "order_no", "주문번호", "번호"],
  name: ["name", "customer", "member", "user", "이름", "성함", "주문자"],
  size: ["size", "사이즈", "크기"],
  qty: ["qty", "quantity", "count", "amount", "수량", "개수"],
};
const normHeader = (h: string) =>
  h.trim().toLowerCase().replace(/[\s_-]+/g, "");
const FIELD_BY_ALIAS = new Map<string, CoreField>();
for (const field of CORE_COLUMNS)
  for (const alias of HEADER_ALIASES[field])
    FIELD_BY_ALIAS.set(normHeader(alias), field);
const CSV_SHAPE_ERROR =
  "예시 CSV와 같은 4개 열로 주문 1~2,000건을 입력하세요.";
export type Order = z.output<typeof row> & {
  // Non-core columns preserved verbatim (header -> raw cell value).
  extra?: Record<string, string>;
  // Original header row order, so exports round-trip extra columns untouched.
  columns?: string[];
};
export function parseOrders(text: string): Order[] {
  if (text.length > 500000) throw Error("500KB 이하의 주문표를 사용하세요.");
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    skipEmptyLines: "greedy",
    delimiter: ",",
  });
  const [head, ...rows] = parsed.data;
  if (
    parsed.errors.length ||
    !head ||
    !rows.length ||
    rows.length > 2000 ||
    head.some((h) => !String(h ?? "").trim()) ||
    new Set(head.map(normHeader)).size !== head.length
  )
    throw Error(CSV_SHAPE_ERROR);
  const canonical = head.map(
    (h) => FIELD_BY_ALIAS.get(normHeader(String(h))) ?? null,
  );
  const mappedFields = canonical.filter((f): f is CoreField => f !== null);
  // All four core columns must appear exactly once; extra columns are allowed.
  if (new Set(mappedFields).size !== 4 || mappedFields.length !== 4)
    throw Error(CSV_SHAPE_ERROR);
  const legacy =
    head.length === 4 && CORE_COLUMNS.every((c, i) => head[i] === c);
  const ids = new Set<string>();
  return rows.map((cells, i) => {
    if (cells.length !== head.length)
      throw Error(
        i + 2 + "행의 주문번호 중복, 이름, 사이즈 또는 수량을 확인하세요.",
      );
    const core: Record<string, string | undefined> = {};
    const extra: Record<string, string> = {};
    head.forEach((h, j) => {
      const field = canonical[j];
      if (field) core[field] = cells[j]?.trim();
      else extra[String(h)] = cells[j] ?? "";
    });
    const r = row.safeParse(core);
    if (!r.success || ids.has(r.data.order_id))
      throw Error(
        i + 2 + "행의 주문번호 중복, 이름, 사이즈 또는 수량을 확인하세요.",
      );
    ids.add(r.data.order_id);
    if (legacy) return r.data;
    return {
      ...r.data,
      ...(Object.keys(extra).length ? { extra } : {}),
      columns: head.map((h) => String(h)),
    };
  });
}
export function toCSV(rows: Order[]) {
  const columns =
    rows.find((r) => r.columns?.length)?.columns ?? [...CORE_COLUMNS];
  const data = rows.map((r) => {
    const out: Record<string, string | number> = {};
    for (const col of columns) {
      const field = FIELD_BY_ALIAS.get(normHeader(col));
      out[col] = field ? r[field] : (r.extra?.[col] ?? "");
    }
    return out;
  });
  return (
    "\uFEFF" +
    Papa.unparse(data, {
      columns,
      newline: "\r\n",
    })
  );
}
