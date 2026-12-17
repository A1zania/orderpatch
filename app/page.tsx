"use client";
import { useState, useRef, useLayoutEffect, useEffect } from "react";
import {
  Upload,
  Download,
  ArrowRight,
  Play,
  Check,
  Undo2,
  FileSpreadsheet,
  ChevronDown,
  CircleAlert,
  RotateCcw,
} from "lucide-react";
import Pattern from "./Pattern";
import { parseOrders, toCSV, type Order } from "../lib/csv.ts";
import { CHAOS_CSV, CHAOS_MESSAGES } from "../lib/chaosScenario.ts";
import {
  analyze,
  applyOrders,
  attachRawSource,
  auditReport,
  crossCheck,
  mentionsOrderId,
  resolveHold,
  type Change,
} from "../lib/reconcile.ts";
// The public walkthrough uses local rules on six messages. The optional
// 15-line chaos exercise uses a separate copy of the same order sheet.
const PUBLIC_DEMO = process.env.NEXT_PUBLIC_PUBLIC_DEMO === "1";
const PUBLIC_DEMO_ORDERS = PUBLIC_DEMO ? parseOrders(CHAOS_CSV) : null;
const PUBLIC_DEMO_MESSAGES = [
  "[10:03 AM] Alex: C01 change to XL, qty 4",
  "[10:05 AM] Minji: C02 L로 변경",
  "[10:07 AM] Chris: C03 두 장 추가",
  "[10:11 AM] Minji: 민지 L로 변경",
  "[10:14 AM] Pat: C07 M으로 변경",
  "[10:16 AM] Dana: C09 add 1",
].join("\n");
const sample =
  "A01 민지 XL 한 장으로\n준호 두 장으로 부탁해요\n민지 L로 변경\n소라 하나 더 추가요\n지우 S로요";
type Lang = "ko" | "en";
// The duplicate-name hold for the two customers called 민지 (C06, C16).
function isMinjiHold(c: Change) {
  return (
    !c.after &&
    !!c.candidates &&
    c.candidates.includes("C06") &&
    c.candidates.includes("C16")
  );
}
const englishOrdersCsv = `order_id,name,size,qty
A01,Alex,S,2
A02,Alex,M,1
A03,Minji,S,2
A04,Dana,S,2
A05,Jisoo,M,3
`;
const englishSample = [
  "Alex change to L",
  "A01 Alex change to XL",
  "[10:42 AM] Sarah: A02 add 2",
  "A04 cancel",
].join("\n");
// Korean reason/error strings come from the shared analysis library; translate
// them for display without touching the Korean-first source of truth.
const englishMessages: Record<string, string> = {
  "이름과 주문번호 불일치": "Name and order ID do not match",
  "동명이인 · 주문번호 필요": "Duplicate name · order ID required",
  "주문번호 또는 이름 확인": "Check the order ID or name",
  "원문에 없는 주문번호": "Order ID missing from the original message",
  "사이즈 확인 필요": "Check the size",
  "불완전한 변경 요청": "Incomplete change request",
  "수량 또는 의도 확인": "Check the quantity or intent",
  "지원하지 않는 표현": "Unsupported wording",
  "수량 범위 초과": "Quantity out of range",
  "변경 사항 없음": "No change",
  "동일 주문에 요청이 여러 건": "Multiple requests for the same order",
  "AI와 규칙 분석 불일치": "AI and rule analysis disagree",
  "AI 응답 수 불일치": "AI response count mismatch",
  "원문 취소·불확실 표현 감지":
    "Cancel or uncertain wording in the original message",
  "500KB 이하의 CSV만 지원합니다.": "Only CSV files under 500 KB are supported.",
  "500KB 이하의 주문표를 사용하세요.": "Use an order sheet under 500 KB.",
  "예시 CSV와 같은 4개 열로 주문 1~2,000건을 입력하세요.":
    "Provide 1–2,000 orders with the same four columns as the sample CSV.",
  "요청을 1~30건 입력하세요.": "Enter 1–30 requests.",
  "AI 확인에 실패했습니다. 연결을 확인하거나 AI 검토를 끄고 다시 시도하세요.":
    "AI check failed. Check your connection or turn off AI review and try again.",
  "메시지를 30건 이하로 나눠 주세요.": "Split the messages into 30 or fewer.",
  "대화에서 주문 변경 요청을 찾지 못했습니다.":
    "No order change requests found in the conversation.",
  "AI 응답 형식이 올바르지 않습니다.": "AI response format is invalid.",
  "예시 주문표.csv": "sample-orders.csv",
};
function localize(message: string, lang: Lang) {
  if (lang === "ko" || !message) return message;
  if (englishMessages[message]) return englishMessages[message];
  const row = /^(\d+)행의 주문번호 중복, 이름, 사이즈 또는 수량을 확인하세요\.$/.exec(
    message,
  );
  if (row)
    return `Check duplicate order ID, name, size, or quantity on row ${row[1]}.`;
  // Never leak Korean library text into the English UI.
  if (/[가-힣]/.test(message)) return "Check the request or input and try again.";
  return message;
}
// Extended sizes are valid only when the uploaded CSV actually contains them.
const EXTENDED_SIZES = ["XS", "XXL", "2XL", "3XL"];
// Original pasted lines that Nexus did not turn into extracted change lines
// (greetings, small talk, links) are surfaced instead of silently dropped.
function ignoredNonOrderLines(
  source: string,
  changes: Change[],
  orders: Order[],
): string[] {
  const originals = source
    .split(/[\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  // A recovered duplicate-name hold already accounts for its original line.
  const pool = changes.map((c) => c.source);
  const ignored: string[] = [];
  for (const line of originals) {
    let idx = pool.findIndex((ex) => ex === line);
    if (idx < 0) {
      const ids = orders
        .filter((o) => mentionsOrderId(line, o.order_id))
        .map((o) => o.order_id);
      if (ids.length)
        idx = pool.findIndex((ex) => ids.some((id) => mentionsOrderId(ex, id)));
    }
    if (idx < 0) {
      const names = orders
        .filter((o) => line.includes(o.name))
        .map((o) => o.name);
      if (names.length)
        idx = pool.findIndex((ex) => names.some((name) => ex.includes(name)));
    }
    if (idx >= 0) pool.splice(idx, 1);
    else ignored.push(line);
  }
  return ignored;
}
function Delta({ from, to }: { from: string; to: string }) {
  return from === to ? (
    <span className="same">{from}</span>
  ) : (
    <span className="delta">
      <del>{from}</del>
      <ArrowRight />
      <ins>{to}</ins>
    </span>
  );
}
export default function Page() {
  const [orders, setOrders] = useState<Order[]>([]),
    [file, setFile] = useState(""),
    [text, setText] = useState("");
  const [changes, setChanges] = useState<Change[]>([]),
    [approved, setApproved] = useState<number[]>([]);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [ai, setAI] = useState(false);
  const [lang, setLang] = useState<Lang>(PUBLIC_DEMO ? "en" : "ko");
  const [nexusMs, setNexusMs] = useState<number | null>(null);
  const [ignoredLines, setIgnoredLines] = useState<string[] | null>(null);
  const tr = (ko: string, en: string) => (lang === "ko" ? ko : en);
  const upload = useRef<HTMLInputElement>(null);
  function reset() {
    setChanges([]);
    setApproved([]);
    setError("");
    setFilter("전체");
    setCompact(false);
    setNexusMs(null);
    setIgnoredLines(null);
  }
  async function load(f?: File) {
    setBusy(true);
    setError("");
    try {
      if (f && f.size > 500000) throw Error("500KB 이하의 CSV만 지원합니다.");
      const data = f
        ? await f.text()
        : await (await fetch("/orders.csv")).text();
      const rows = parseOrders(data);
      reset();
      setOrders(rows);
      setFile(f?.name || tr("예시 주문표.csv", "sample-orders.csv"));
      setText(f ? "" : sample);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function loadEnglish() {
    try {
      const rows = parseOrders(englishOrdersCsv);
      reset();
      setOrders(rows);
      setFile("english-example-orders.csv");
      setText(englishSample);
      setLang("en");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function loadChaos() {
    try {
      const rows = parseOrders(CHAOS_CSV);
      reset();
      setOrders(rows);
      setFile("50-orders-chaos.csv");
      setText(CHAOS_MESSAGES);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const aiFailure =
    "AI 확인에 실패했습니다. 연결을 확인하거나 AI 검토를 끄고 다시 시도하세요.";
  async function extractFreeform(rawText: string): Promise<string[]> {
    const knownSizes = [
      "S",
      "M",
      "L",
      "XL",
      ...EXTENDED_SIZES.filter((s) => orders.some((o) => o.size === s)),
    ];
    const res = await fetch("/api/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "freeform",
        rawText,
        knownSizes,
      }),
    });
    if (!res.ok) throw Error(aiFailure);
    const data = await res.json().catch(() => null);
    if (
      !data ||
      !Array.isArray(data.lines) ||
      data.lines.some((line: unknown) => typeof line !== "string")
    )
      throw Error("AI 응답 형식이 올바르지 않습니다.");
    return data.lines.map((line: string) => line.trim()).filter(Boolean);
  }
  async function analyzeText(source: string, allowFreeform: boolean) {
    let next = analyze(orders, source);
    if (!next.length || next.length > 30)
      throw Error("요청을 1~30건 입력하세요.");
    let rawSource: string | null = null;
    let nexusMs = 0;
    if (
      allowFreeform &&
      ai &&
      next.some((c) => c.reason === "지원하지 않는 표현")
    ) {
      const t0 = performance.now();
      const lines = await extractFreeform(source);
      nexusMs += performance.now() - t0;
      if (!lines.length)
        throw Error("대화에서 주문 변경 요청을 찾지 못했습니다.");
      if (lines.length > 30)
        throw Error("메시지를 30건 이하로 나눠 주세요.");
      // Keep the user's original text in the textarea; only analyze the
      // normalized lines and remember the original as audit evidence.
      rawSource = source;
      next = analyze(orders, lines.join("\n"));
      if (!next.length || next.length > 30)
        throw Error("요청을 1~30건 입력하세요.");
    }
    const inputs = next
      .filter((c) => c.after)
      .map((c) => ({
        size: c.before!.size,
        qty: c.before!.qty,
        tokens: c.tokens,
      }));
    if (ai && inputs.length) {
      const t0 = performance.now();
      const res = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inputs),
      });
      nexusMs += performance.now() - t0;
      if (!res.ok) throw Error(aiFailure);
      next = crossCheck(next, await res.json());
    }
    if (rawSource !== null) next = attachRawSource(next, rawSource, orders);
    return {
      changes: next,
      nexusMs: Math.round(nexusMs),
      ignoredLines:
        rawSource !== null ? ignoredNonOrderLines(rawSource, next, orders) : null,
    };
  }
  async function run() {
    reset();
    setBusy(true);

    try {
      const {
        changes: next,
        nexusMs: ms,
        ignoredLines: ignored,
      } = await analyzeText(text, true);
      setChanges(next);
      setNexusMs(ms > 0 ? ms : null);
      setIgnoredLines(ignored);
      setCompact(true);
      focusNext.current = "heading";
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function tidy() {
    reset();
    setBusy(true);
    try {
      const t0 = performance.now();
      const lines = await extractFreeform(text);
      const tidyMs = performance.now() - t0;
      if (!lines.length)
        throw Error("대화에서 주문 변경 요청을 찾지 못했습니다.");
      if (lines.length > 30)
        throw Error("메시지를 30건 이하로 나눠 주세요.");
      const normalized = lines.join("\n");
      const analyzed = await analyzeText(normalized, false);
      const next = attachRawSource(analyzed.changes, text, orders);
      setChanges(next);
      setIgnoredLines(ignoredNonOrderLines(text, next, orders));
      const totalMs = Math.round(tidyMs + analyzed.nexusMs);
      setNexusMs(totalMs > 0 ? totalMs : null);
      setCompact(true);
      focusNext.current = "heading";
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const updated = applyOrders(orders, changes, approved);
  const held = changes.filter((c) => !c.after).length;
  const suggested = changes.filter((c) => c.after).length;
  const preservedRows = updated.filter(
    (o, i) => o.size === orders[i].size && o.qty === orders[i].qty,
  ).length;
  function save() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([toCSV(updated)], { type: "text/csv;charset=utf-8" }),
    );
    a.download = "orderpatch-approved.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function saveAudit() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(
        [auditReport(orders, changes, approved, ignoredLines?.length ?? 0)],
        { type: "text/plain;charset=utf-8" },
      ),
    );
    a.download = "orderpatch-audit.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const [compact, setCompact] = useState(false);
  const [drag, setDrag] = useState(false);
  const [filter, setFilter] = useState("전체");
  const output = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<number | "heading" | null>(null);
  const actions = useRef(new Map<number, HTMLButtonElement>());
  // Public demo starts already loaded and analyzed using local rules only
  // (no network, no AI switch), so it works without any API key.
  useEffect(() => {
    if (!PUBLIC_DEMO_ORDERS) return;
    try {
      const rows = PUBLIC_DEMO_ORDERS;
      const next = analyze(rows, PUBLIC_DEMO_MESSAGES);
      setOrders(rows);
      setFile("50-orders-chaos.csv");
      setText(PUBLIC_DEMO_MESSAGES);
      setChanges(next);
      setCompact(true);
    } catch (e) {
      setError((e as Error).message);
    }
    // Run once on first mount for the public demo build only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    const el = next === "heading" ? output.current : actions.current.get(next);
    el?.focus();
  }, [approved, changes]);
  const count = text.split(/[\n|]+/).filter((s) => s.trim()).length;
  const tabs = [
    { value: "전체", label: tr("전체", "All") },
    { value: "검토 대기", label: tr("검토 대기", "Pending") },
    { value: "보류", label: tr("보류", "On hold") },
    { value: "승인 완료", label: tr("승인 완료", "Approved") },
  ];
  const totals = [
    changes.length,
    changes.length - held - approved.length,
    held,
    approved.length,
  ];
  const indices = changes
    .map((_, i) => i)
    .filter(
      (i) =>
        filter === "전체" ||
        filter ===
          (changes[i].reason
            ? "보류"
            : approved.includes(i)
              ? "승인 완료"
              : "검토 대기"),
    );
  // An uploaded file can have the same name. Only guide the bundled example.
  const isPublicDemoScenario =
    orders === PUBLIC_DEMO_ORDERS && text === PUBLIC_DEMO_MESSAGES;
  // Keep the same card first after choosing a candidate.
  const minjiIndex = isPublicDemoScenario
    ? changes.findIndex((c) => c.source.includes("민지 L로 변경"))
    : -1;
  const orderedIndices = indices.includes(minjiIndex)
    ? [minjiIndex, ...indices.filter((i) => i !== minjiIndex)]
    : indices;
  function resolve(i: number, orderId: string) {
    const next = resolveHold(orders, changes, i, orderId);
    setChanges(changes.map((c, j) => (j === i ? next : c)));
    if (filter === "보류") setFilter("전체");
    focusNext.current = i;
  }
  function toggle(i: number) {
    setApproved(
      approved.includes(i) ? approved.filter((x) => x !== i) : [...approved, i],
    );
    if (filter !== "전체") {
      const at = orderedIndices.indexOf(i);
      focusNext.current =
        orderedIndices[at + 1] ?? orderedIndices[at - 1] ?? "heading";
      if (orderedIndices.length === 1) setFilter("전체");
    }
  }
  const ready = changes.length > 0;
  // One linear workflow: 1 input → 2 review → 3 finalized approved sheet.
  const step = !ready ? 1 : approved.length ? 3 : 2;
  const steps = [
    {
      ko: "입력",
      en: "Input",
      koSub: "주문표 · 변경 메시지",
      enSub: "Order sheet · messages",
    },
    {
      ko: "검토",
      en: "Review",
      koSub: "변경 확인 · 승인",
      enSub: "Check changes · approve",
    },
    {
      ko: "승인본 확정",
      en: "Finalize",
      koSub: "CSV 저장 · 감사 리포트",
      enSub: "Save CSV · audit report",
    },
  ];
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand">
            <svg width="32" height="32" viewBox="0 0 40 40" aria-hidden="true">
              <rect width="40" height="40" rx="9" fill="#006747" />
              <path
                d="M8 12H32M8 28H13L20 19L27 28H32"
                fill="none"
                stroke="#edffbd"
                strokeWidth="3.7"
                strokeLinejoin="round"
              />
            </svg>
            OrderPatch
          </div>
          <div className="bar-right">
            <div
              className="lang"
              role="group"
              aria-label={tr("언어 선택", "Language")}
            >
              <button
                type="button"
                aria-pressed={lang === "ko"}
                onClick={() => setLang("ko")}
              >
                KO
              </button>
              <button
                type="button"
                aria-pressed={lang === "en"}
                onClick={() => setLang("en")}
              >
                EN
              </button>
            </div>
            <a href="/orders.csv" download>
              <Download />
              <span>{tr("CSV 양식 받기", "Download CSV template")}</span>
            </a>
          </div>
        </div>
      </header>
      <main className="wrap">
        <div className="title">
          <div className="title-copy">
            <h1>{tr("주문 변경 검토", "Review order changes")}</h1>
            <p className="tagline">
              {tr(
                "난장판 단체 주문 대화를 검증된 주문표로 — 승인한 변경만 정확히 반영합니다.",
                "Turn messy group chats into a verified order sheet, one approved change at a time.",
              )}
            </p>
          </div>
          <div className="samples">
            <button
              className="sample start"
              disabled={busy}
              onClick={() => load()}
            >
              <Play />
              {tr("예시로 시작하기", "Start with sample")}
            </button>
            <div className="samples-more">
              <button className="sample" disabled={busy} onClick={loadEnglish}>
                <Play />
                Load English Example
              </button>
              <button
                className="sample chaos"
                disabled={busy}
                onClick={loadChaos}
              >
                <Play />
                {tr("50건 실전 난장판 시연", "50-Order Chaos Demo")}
              </button>
            </div>
          </div>
        </div>
        <nav className="steps" aria-label={tr("진행 단계", "Progress steps")}>
          <ol>
            {steps.map((s, i) => {
              const n = i + 1;
              return (
                <li
                  key={s.ko}
                  className={n === step ? "active" : n < step ? "done" : ""}
                  aria-current={n === step ? "step" : undefined}
                >
                  <span className="step-num" aria-hidden="true">
                    {n}
                  </span>
                  <span className="step-text">
                    <strong>{tr(s.ko, s.en)}</strong>
                    <small>{tr(s.koSub, s.enSub)}</small>
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="desk">
          <section className={"input" + (compact && ready ? " collapsed" : "")}>
            <div className="heading">
              <h2>{tr("주문 자료", "Order data")}</h2>
              {ready && (
                <button
                  className="fold link"
                  aria-expanded={!compact}
                  onClick={() => setCompact(!compact)}
                >
                  {compact
                    ? tr("입력 다시 보기", "Show inputs")
                    : tr("접기", "Collapse")}
                  <ChevronDown />
                </button>
              )}
            </div>
            <div className="fields">
              <input
                ref={upload}
                hidden
                type="file"
                accept=".csv"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) load(f);
                  e.target.value = "";
                }}
              />
              <button
                className={
                  "drop" + (drag ? " drag" : "") + (file ? " loaded" : "")
                }
                disabled={busy}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  const f = e.dataTransfer.files[0];
                  if (f && !busy) load(f);
                }}
                onClick={() => upload.current?.click()}
              >
                {file ? <FileSpreadsheet /> : <Upload />}
                <strong>
                  {file
                    ? localize(file, lang)
                    : tr("주문 CSV 불러오기", "Upload order CSV")}
                </strong>
                <span>
                  {file
                    ? tr(
                        orders.length + "건 · 파일 바꾸기",
                        orders.length + " orders · Change file",
                      )
                    : tr(
                        "파일을 끌어 놓거나 클릭하세요",
                        "Drag a file here or click to browse",
                      )}
                </span>
              </button>
              <div className="meta">
                <label htmlFor="messages">
                  {tr("변경 메시지", "Change requests")}
                </label>
                <span className={count > 30 ? "excess" : ""}>
                  {count} / 30{lang === "ko" ? "건" : ""}
                </span>
              </div>
              <textarea
                id="messages"
                disabled={busy}
                maxLength={4000}
                value={text}
                placeholder={tr(
                  "한 줄에 한 건씩 붙여넣으세요.\n\nA01 민지 XL 한 장으로\n준호 두 장으로 부탁해요",
                  "Paste one request per line.\n\nA01 Alex change to XL, qty 1\nA03 Minji change to M",
                )}
                onChange={(e) => {
                  reset();
                  setText(e.target.value);
                }}
              />
              {PUBLIC_DEMO ? (
                <p className="demo-badge">Local demo · No data uploaded</p>
              ) : (
                <>
                  <label className="toggle">
                    <input
                      disabled={busy}
                      type="checkbox"
                      role="switch"
                      checked={ai}
                      onChange={(e) => {
                        reset();
                        setAI(e.target.checked);
                      }}
                    />
                    {tr("Nexus AI 교차 검토", "Nexus AI cross-check")}
                  </label>
                  <p className="note">
                    {ai
                      ? tr(
                          "사이즈·수량과 변경 표현, 또는 붙여넣은 대화 원문만 Nexus로 보냅니다. 주문표와 CSV는 전송하지 않습니다.",
                          "Only sizes, quantities, change wording, or the pasted conversation are sent to Nexus. The order sheet and CSV stay local.",
                        )
                      : tr(
                          "주문표와 메시지는 이 브라우저에서 처리합니다.",
                          "Orders and messages are processed in this browser.",
                        )}
                  </p>
                  {ai && (
                    <button
                      type="button"
                      className="sample ai-tidy"
                      disabled={!text.trim() || busy}
                      onClick={tidy}
                    >
                      <ArrowRight />
                      {tr(
                        "AI 대화 정리 (Freeform → Nexus)",
                        "AI tidy chat (Freeform → Nexus)",
                      )}
                    </button>
                  )}
                </>
              )}
              <button
                className="primary full"
                disabled={!count || count > 30 || !orders.length || busy}
                onClick={() => run()}
              >
                {busy
                  ? tr("처리 중…", "Processing…")
                  : tr("변경 요청 분석", "Analyze change requests")}
                <ArrowRight />
              </button>
              {(error || count > 30) && (
                <p role="alert">
                  {error
                    ? localize(error, lang)
                    : tr(
                        "메시지를 30건 이하로 나눠 주세요.",
                        "Split the messages into 30 or fewer.",
                      )}
                </p>
              )}
            </div>
          </section>
          <section className="review" aria-busy={busy}>
            <div className="heading">
              <h2 ref={output} tabIndex={-1}>
                {tr("검토 결과", "Review results")}
              </h2>
              <span role="status">
                {busy
                  ? tr("처리 중…", "Processing…")
                  : ready
                    ? tr(
                        "요청 " +
                          changes.length +
                          "건 · 보류 " +
                          held +
                          "건 · 승인 " +
                          approved.length +
                          "건",
                        changes.length +
                          " requests · " +
                          held +
                          " on hold · " +
                          approved.length +
                          " approved",
                      )
                    : ""}
              </span>
            </div>
            {!ready ? (
              <div className="guide">
                <div className="lead">
                  <div>
                    <h3>
                      {tr("바뀐 부분만", "See every change")}
                      <br />
                      {tr("한눈에 확인하세요.", "at a glance.")}
                    </h3>
                    <p>
                      {tr(
                        "사이즈와 수량이 달라진 곳에",
                        "Differences in size and quantity",
                      )}
                      <br />
                      {tr(
                        "밑줄을 그어 표시합니다.",
                        "are underlined.",
                      )}
                    </p>
                  </div>
                  <Pattern />
                </div>
                <div className="caption">{tr("검토 예시", "Review example")}</div>
                <div className="example">
                  <div>
                    <p>
                      {tr(
                        "“A01 민지 XL 한 장으로”",
                        "“A01 Alex change to XL”",
                      )}
                    </p>
                    <div className="diff">
                      <b>
                        <code>A01</code> {tr("민지", "Alex")}
                      </b>
                      <Delta from={tr("M", "S")} to="XL" />
                      <Delta
                        from={tr("2장", "2 pcs")}
                        to={tr("1장", "2 pcs")}
                      />
                    </div>
                  </div>
                  <span className="ok">
                    <Check />
                    {tr("승인 가능", "Ready to approve")}
                  </span>
                </div>
                <div className="example">
                  <div>
                    <p>
                      {tr("“민지 L로 변경”", "“Alex change to L”")}
                    </p>
                    <div className="reason">
                      <CircleAlert />
                      {tr(
                        "동명이인이 있어 주문번호가 필요합니다.",
                        "Duplicate name — an order ID is required.",
                      )}
                    </div>
                  </div>
                  <span className="hold">{tr("보류", "On hold")}</span>
                </div>
              </div>
            ) : (
              <>
                {isPublicDemoScenario && (
                  <div className="demo-guide">
                    <strong>
                      {tr(
                        "민지가 두 명입니다. 한 명은 세 장, 다른 한 명은 한 장을 주문했어요.",
                        "Two customers named Minji. One ordered three shirts, the other just one.",
                      )}
                    </strong>
                    <p>
                      {tr(
                        `주문 ${orders.length}건 · 메시지 ${count}건 · 검토 대기 ${totals[1]}건 · 보류 ${held}건 · 승인 ${approved.length}건`,
                        `${orders.length} orders · ${count} messages · ${totals[1]} ready to approve · ${held} on hold · ${approved.length} approved`,
                      )}
                    </p>
                    <div className="demo-steps">
                      {approved.length > 0 ? (
                        <span>
                          {tr(
                            `승인본 CSV 저장 · 원본 ${preservedRows}행 보존`,
                            `Save approved CSV · ${preservedRows} rows unchanged`,
                          )}
                        </span>
                      ) : changes[minjiIndex]?.after?.order_id === "C06" ? (
                        <span>
                          {tr(
                            "C06을 선택했습니다. 승인 전에 주문번호를 다시 확인하세요.",
                            "You selected C06. Check the order ID before approving.",
                          )}
                        </span>
                      ) : (
                        <>
                          <span>{tr("① C16 선택", "① Select C16")}</span>
                          <span>{tr("② C16만 승인", "② Approve only C16")}</span>
                          <span>
                            {tr("③ CSV 저장 · 49행 보존", "③ Save CSV · 49 rows unchanged")}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                )}
                <div className="filters">
                  {tabs.map((t, i) => (
                    <button
                      key={t.value}
                      aria-pressed={filter === t.value}
                      onClick={() => setFilter(t.value)}
                    >
                      {t.label} <code>{totals[i]}</code>
                    </button>
                  ))}
                </div>
                <div className="list">
                  {!indices.length && (
                    <p className="none">
                      {tr(
                        "해당하는 요청이 없습니다.",
                        "No matching requests.",
                      )}
                    </p>
                  )}
                  {orderedIndices.map((i) => {
                    const c = changes[i],
                      done = approved.includes(i);
                    return (
                      <article
                        key={i}
                        className={c.reason ? "warn" : done ? "done" : ""}
                      >
                        <div>
                          <p>{c.rawSource ?? c.source}</p>
                          {c.rawSource && c.rawSource !== c.source && (
                            <p className="normalized-source">
                              {tr("AI 정리: ", "AI normalized: ")}
                              {c.source}
                            </p>
                          )}
                          {c.after ? (
                            <div className="diff">
                              <b>
                                <code>{c.after.order_id}</code> {c.after.name}
                              </b>
                              <Delta from={c.before!.size} to={c.after.size} />
                              <Delta
                                from={tr(
                                  c.before!.qty + "장",
                                  c.before!.qty + " pcs",
                                )}
                                to={tr(
                                  c.after.qty + "장",
                                  c.after.qty + " pcs",
                                )}
                              />
                            </div>
                          ) : (
                            <>
                              <div className="reason">
                                <CircleAlert />
                                {localize(c.reason, lang)}
                              </div>
                              {isPublicDemoScenario && isMinjiHold(c) && (
                                <p className="demo-note">
                                  {tr(
                                    "민지 님이 C16이라고 확인해 줬다고 가정해 보세요. 선택 후에도 승인 전까지 주문은 그대로입니다.",
                                    "Suppose Minji confirms C16. Selecting it lets you review the change before approval.",
                                  )}
                                </p>
                              )}
                              {!!c.candidates?.length && (
                                <div className="candidates">
                                  <span>
                                    {PUBLIC_DEMO
                                      ? tr(
                                          "누구의 주문인가요?",
                                          "Which order is it?",
                                        )
                                      : tr(
                                          "후보 주문번호",
                                          "Candidate order IDs",
                                        )}
                                  </span>
                                  {c.candidates.map((id) => {
                                    const cand = PUBLIC_DEMO
                                      ? orders.find((o) => o.order_id === id)
                                      : undefined;
                                    return (
                                      <button
                                        key={id}
                                        type="button"
                                        aria-label={tr(
                                          id + " 후보로 전환",
                                          id + " switch to candidate",
                                        )}
                                        onClick={() => resolve(i, id)}
                                      >
                                        {id}
                                        {cand
                                          ? ` (${cand.size}·${cand.qty}${tr("장", "p")})`
                                          : ""}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                        {c.after ? (
                          <button
                            aria-label={tr(
                              c.after.order_id + (done ? " 승인 취소" : " 승인"),
                              c.after.order_id +
                                (done ? " undo approval" : " approve"),
                            )}
                            ref={(el) => {
                              if (el) actions.current.set(i, el);
                              else actions.current.delete(i);
                            }}
                            onClick={() => toggle(i)}
                          >
                            {done ? <Undo2 /> : <Check />}
                            {done ? tr("취소", "Undo") : tr("승인", "Approve")}
                          </button>
                        ) : (
                          <span className="hold">{tr("보류", "On hold")}</span>
                        )}
                      </article>
                    );
                  })}
                </div>
                <footer>
                  <div
                    className="finalize-summary"
                    role="group"
                    aria-label={tr("확정 요약", "Final summary")}
                  >
                    <div className="stat approved">
                      <span>{tr("승인된 변경", "Approved changes")}</span>
                      <b>{approved.length}</b>
                      <small>{lang === "ko" ? "건" : ""}</small>
                    </div>
                    <div className="stat held">
                      <span>{tr("보류", "On hold")}</span>
                      <b>{held}</b>
                      <small>{lang === "ko" ? "건" : ""}</small>
                    </div>
                    <div className="stat preserved">
                      <span>{tr("원본 보존 행", "Original rows preserved")}</span>
                      <b>{preservedRows}</b>
                      <small>{lang === "ko" ? "건" : ""}</small>
                    </div>
                  </div>
                  <div className="finalize-actions">
                    <button
                      className="link"
                      disabled={!approved.length}
                      onClick={() => {
                        focusNext.current = "heading";
                        setApproved([]);
                        setFilter("전체");
                      }}
                    >
                      <RotateCcw />
                      {tr("승인 초기화", "Reset approvals")}
                    </button>
                    <button
                      className="primary"
                      disabled={!approved.length}
                      onClick={save}
                    >
                      <Download />
                      {tr("승인본 CSV 저장", "Save approved CSV")}
                    </button>
                    <button onClick={saveAudit}>
                      <Download />
                      {tr("감사 리포트 저장", "Save audit report")}
                    </button>
                  </div>
                </footer>
                <div
                  className="telemetry"
                  role="status"
                  aria-label={tr("Nexus 텔레메트리", "Nexus telemetry")}
                >
                  <span>
                    {tr("Nexus 응답 시간(ms)", "Nexus response time (ms)")}{" "}
                    <b>{nexusMs === null ? "—" : nexusMs}</b>
                  </span>
                  <span>
                    {tr("자동 제안", "Auto suggestions")} <b>{suggested}</b>
                    {lang === "ko" ? "건" : ""}
                  </span>
                  <span>
                    {tr("안전망 차단(보류)", "Safety-net holds")} <b>{held}</b>
                    {lang === "ko" ? "건" : ""}
                  </span>
                  <span>
                    {tr("원본 보존 행", "Original rows preserved")}{" "}
                    <b>{preservedRows}</b>
                    {lang === "ko" ? "건" : ""}
                  </span>
                </div>
              </>
            )}
            {ignoredLines !== null && (
              <details className="ignored">
                <summary>
                  <ChevronDown />
                  {tr(
                    "무시된 잡담/비주문 줄 " +
                      ignoredLines.length +
                      "건 (클릭해 확인)",
                    "Ignored non-order chat (" +
                      ignoredLines.length +
                      " lines — click to inspect)",
                  )}
                </summary>
                {ignoredLines.length ? (
                  <ul>
                    {ignoredLines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="ignored-none">
                    {tr("무시된 줄이 없습니다.", "No ignored lines.")}
                  </p>
                )}
              </details>
            )}
          </section>
        </div>
        {orders.length > 0 && (
          <details>
            <summary>
              <ChevronDown />
              {tr(
                "저장할 주문표 미리보기 · " +
                  orders.length +
                  "건 / 총 " +
                  updated.reduce((s, r) => s + r.qty, 0) +
                  "장",
                "Preview order sheet to save · " +
                  orders.length +
                  " orders / " +
                  updated.reduce((s, r) => s + r.qty, 0) +
                  " pcs total",
              )}
            </summary>
            <table>
              <thead>
                <tr>
                  <th>{tr("주문번호", "Order ID")}</th>
                  <th>{tr("이름", "Name")}</th>
                  <th>{tr("사이즈", "Size")}</th>
                  <th>{tr("수량", "Qty")}</th>
                </tr>
              </thead>
              <tbody>
                {updated.map((o, i) => (
                  <tr
                    key={o.order_id}
                    className={o !== orders[i] ? "done" : ""}
                  >
                    <td>{o.order_id}</td>
                    <td>{o.name}</td>
                    <td>{o.size}</td>
                    <td>{o.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </main>
    </>
  );
}
