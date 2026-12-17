import { z } from "zod";
const SIZES = ["S", "M", "L", "XL", "XS", "XXL", "2XL", "3XL"] as const;
const row = z
  .object({
    size: z.enum(SIZES),
    qty: z.number().int().min(1).max(9999),
  })
  .strict();
// Korean and English change-expression vocabulary accepted from the client.
const KOREAN_TOKENS = [
  "하나", "다섯", "여섯", "일곱", "여덟", "아홉", "열", "한", "두", "세", "네",
  "장", "벌", "개", "총", "대신", "에서", "추가", "더", "늘려", "빼", "줄여",
  "감소", "로", "으로", "변경", "사이즈", "수량", "수정", "바꿔", "주세요",
  "부탁", "스몰", "미디엄", "라지", "엑스라지",
];
const ENGLISH_TOKENS = (
  "change changes switch to size qty quantity pcs pc piece pieces add adds " +
  "remove removes more less extra increase decrease reduce subtract minus plus " +
  "set update please from into as for and the a an by of it this that with " +
  "want need order hi hello thanks thank okay ok yes actually instead but only " +
  "just confirm new total count item items number now also then can could would " +
  "you your i my me is be should will lets let do not no dont cant wont " +
  "cancel cancelled maybe perhaps unsure never without"
).split(" ");
const TOKEN_WORDS = new Set(
  [...KOREAN_TOKENS, ...ENGLISH_TOKENS].map((w) => w.toLowerCase()),
);
const SIZE_TOKENS = new Set(["s", "m", "l", "xl", "xs", "xxl", "2xl", "3xl"]);
function validTokens(value: string): boolean {
  const parts = value.trim().split(/\s+/);
  if (!parts.length || !parts[0]) return false;
  return parts.every((raw) => {
    const p = raw.replace(/[,.;:!?]+$/, "").toLowerCase();
    if (!p) return false;
    if (SIZE_TOKENS.has(p)) return true;
    if (/^\d{1,4}$/.test(p)) return true;
    if (/^[+-]\d{1,4}$/.test(p)) return true;
    if (p === "->" || p === "=>" || p === "→") return true;
    if (/^(?:->|=>|→)(?:xs|xxl|2xl|3xl|xl|s|m|l)$/.test(p)) return true;
    return TOKEN_WORDS.has(p);
  });
}
const input = z
  .array(
    row
      .extend({
        tokens: z.string().max(120).refine(validTokens),
      })
      .strict(),
  )
  .min(1)
  .max(30);
const freeformInput = z
  .object({
    mode: z.literal("freeform"),
    rawText: z.string().trim().min(1).max(4000),
    knownSizes: z
      .array(z.enum(SIZES))
      .min(1)
      .max(8)
      .optional(),
  })
  .strict();
const freeformLine = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((s) => !/[\r\n]/.test(s));
const freeformOutput = z
  .object({ lines: z.array(freeformLine).max(30) })
  .strict();
// Only the pasted conversation is forwarded: no CSV, order IDs, or names list.
function cleanRawText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);
}
function stripFence(raw: string): string {
  return raw.replace(/^\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*$/gi, "");
}
function modelText(data: unknown): string | null {
  const choice = (
    data as { choices?: { message?: { content?: unknown } }[] }
  )?.choices?.[0]?.message?.content;
  if (typeof choice === "string") return choice;
  if (Array.isArray(choice)) {
    const parts = choice
      .filter(
        (p): p is { type: string; text: string } =>
          !!p && typeof p === "object" && (p as { type?: string }).type === "text",
      )
      .map((p) => p.text)
      .filter((t) => typeof t === "string");
    if (parts.length) return parts.join("");
  }
  return null;
}
async function extractFreeform(
  body: z.infer<typeof freeformInput>,
  error: (status: number, code: string) => Response,
) {
  const rawText = cleanRawText(body.rawText);
  if (!rawText) return error(400, "INVALID_REQUEST");
  const sizes = (body.knownSizes ?? ["S", "M", "L", "XL"]).join(", ");
  try {
    const response = await fetch(
      "https://api.fireworks.ai/inference/v1/chat/completions",
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(45000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + process.env.ORDERPATCH_NEXUS_KEY,
          "x-nexus-providers": "fireworks",
        },
        body: JSON.stringify({
          model: "auto",
          max_tokens: 1024,
          temperature: 0,
          messages: [
            {
              role: "system",
              content:
                'You extract order-change requests from free-form Korean/English chat messages. Return only JSON: {"lines":string[]}. Each line is one standalone change request that starts with the order ID or a clearly mentioned customer name, e.g. "A01 change to XL", "A01 add 2", "A01 qty 3", "A01 XL 한 장으로", "민지 L로 변경", "A01 두 장 추가". Ignore greetings, small talk, links, questions and messages with no order change. Never invent order IDs, names, sizes or quantities. Keep stated sizes and quantities exactly. Do not include timestamps, sender labels or explanations. Valid sizes: ' +
                sizes +
                '. If nothing changes orders, return {"lines":[]}. Return at most 30 lines.',
            },
            { role: "user", content: rawText },
          ],
        }),
      },
    );
    if (!response.ok) return error(502, "UPSTREAM_ERROR");
    const data = await response.json().catch(() => null);
    const raw = modelText(data);
    if (!raw) return error(502, "INVALID_RESPONSE");
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFence(raw));
    } catch {
      return error(502, "INVALID_RESPONSE");
    }
    const result = freeformOutput.safeParse(parsed);
    if (!result.success) return error(502, "INVALID_RESPONSE");
    return Response.json({ lines: result.data.lines });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    return name === "TimeoutError" || name === "AbortError"
      ? error(504, "TIMEOUT")
      : error(502, "UPSTREAM_ERROR");
  }
}
export async function POST(req: Request) {
  const error = (status: number, code: string) =>
    Response.json({ error: "AI 확인 실패", code }, { status });
  if (!process.env.ORDERPATCH_NEXUS_KEY) return error(503, "MISSING_KEY");
  if (
    !/^127\.0\.0\.1:\d+$/.test(req.headers.get("host") || "") ||
    req.headers.get("origin") !== "http://" + req.headers.get("host") ||
    req.headers.get("content-type") !== "application/json" ||
    Number(req.headers.get("content-length")) > 24000
  )
    return error(403, "FORBIDDEN");
  const body = await req.json().catch(() => null);
  if (Array.isArray(body)) {
    const items = input.safeParse(body);
    if (!items.success) return error(400, "INVALID_REQUEST");
    try {
      const response = await fetch(
        "https://api.fireworks.ai/inference/v1/messages",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(45000),
          headers: {
            "Content-Type": "application/json",
            "anthropic-version": "2023-06-01",
            Authorization: "Bearer " + process.env.ORDERPATCH_NEXUS_KEY,
            "x-nexus-providers": "fireworks",
          },
          body: JSON.stringify({
            model: "auto",
            max_tokens: 2048,
            system:
              'Return only a JSON array of final {"size":"S","qty":1} objects in input order. Each input has old size and qty and Korean or English change tokens. Use last size mentioned. 더/추가/늘려 and add/increase mean increase by the stated count once, 빼/줄여/감소 and remove/decrease decrease, other counts replace. When a target count follows "to" (e.g. "change to 3", "increase to 3", "set to 3"), use that number as the final quantity. Preserve unspecified values. 한 or 하나=1, 두=2, 세=3, 네=4.',
            messages: [{ role: "user", content: JSON.stringify(items.data) }],
          }),
        },
      );
      if (!response.ok) return error(502, "UPSTREAM_ERROR");
      const data = await response.json();
      const raw = data.content.find(
        (x: { type: string }) => x.type === "text",
      ).text;
      const results = z
        .array(row)
        .length(items.data.length)
        .parse(JSON.parse(stripFence(raw)));
      return Response.json(results);
    } catch {
      return error(502, "UPSTREAM_ERROR");
    }
  }
  const freeform = freeformInput.safeParse(body);
  if (!freeform.success) return error(400, "INVALID_REQUEST");
  return extractFreeform(freeform.data, error);
}
