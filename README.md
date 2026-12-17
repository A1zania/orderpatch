# OrderPatch — Turn Messy Chats into Verified Data Changes

![Tests](https://img.shields.io/badge/tests-105%2F105%20passing-046c4e)
![Next.js](https://img.shields.io/badge/Next.js-16.5-111815)
![Fireworks Nexus](https://img.shields.io/badge/Fireworks%20Nexus-Open%20Weights-ff6b00)
![License](https://img.shields.io/badge/license-MIT-4b5c53)

**AI reads the chat. Rules validate the changes. Humans approve what gets applied.**

OrderPatch turns unstructured conversations into reviewable, auditable data changes. Fireworks Nexus Auto extracts intent, deterministic rules flag risky edits, and users approve each change before export. Our first use case is group merchandise orders, where one ambiguous message can change the wrong person's order.

![OrderPatch Workbench](docs/screenshot.png)

```mermaid
flowchart LR
  A["Messy Group Chat + CSV"] --> B["Fireworks Nexus Auto\n(Freeform Intent Extraction)"]
  B --> C["Deterministic Guardrails\n(Zod + Ambiguity/Cancel Holds)"]
  C --> D["Human Review\n(Inline Disambiguation + Approve/Undo)"]
  D --> E["Verified CSV + Audit Report\n(Extra Columns Preserved)"]
```

A group merchandise organizer can paste last-minute Korean or English messages, check each proposed size or quantity change, and export only the edits they approve. When two people share a name, an order ID can disambiguate them; a candidate button on the held card resolves the ambiguity inline without clearing other approvals. The original order file stays on the device.

The single end-to-end story, used in both the demo and the benchmark: minutes before the deadline, a 50-row order sheet meets a 15-line mixed Korean/English messenger thread (`lib/chaosScenario.ts`). Fireworks Nexus Auto interprets the unstructured chat, deterministic guardrails prevent duplicate-name and cancellation misapplication, and the three-step flow — input → review → approved CSV — verifies all 50 rows losslessly.

## Run locally

Use Node.js 22.24.0 with npm 10 or newer. Python 3.12 is only needed for the independent CSV scorer.

    npm ci
    npm test
    npm run build
    npm start -- --port 3217

Open http://127.0.0.1:3217 and click **예시로 시작하기** (Start with sample), then **변경 요청 분석** (Analyze change requests). The default workflow needs no key. Leave **민지 L로 변경** on hold because A01 and A03 share that name, or click the **A03** candidate button on that card to turn the hold into a proposal for A03 while keeping any existing approval. Approve **A01 민지 XL 한 장으로**, inspect the preview, and click **승인본 CSV 저장**. A01 should be XL × 1 and all other rows should match the input. **취소** reverses an approval before export. **감사 리포트 저장** (Save audit report) downloads `orderpatch-audit.txt` with the approved changes, source quotes, holds and candidates.

Use the **KO / EN** toggle in the header to switch the interface between Korean and English. **Load English Example** loads a small English order sheet and English messages (including a messenger timestamp and sender prefix) and switches the interface to English.

Public demo build: `NEXT_PUBLIC_PUBLIC_DEMO=1 npm run build` starts in English with the chaos scenario pre-loaded and analyzed, pins the duplicate-name Minji hold to the top, and hides the AI switch so no key is needed.

## Input and trust boundaries

- Use UTF-8 CSV with 1–2,000 unique orders, up to 500 KB. See samples/orders.csv. Korean and English headers are mapped automatically (for example 주문번호/이름/사이즈/수량 or id/customer/size/quantity, case and spacing insensitive); any additional columns such as color, item or notes are preserved verbatim and round-trip on export. Use simple Latin or numeric IDs and Korean or Latin names. Base sizes are S, M, L and XL; extended sizes XS, XXL, 2XL and 3XL are accepted in the CSV (case-insensitive) and become valid change targets only when the uploaded CSV actually contains them. Quantities are integers from 1 to 9,999.
- Start each message with an ID, a name or both, separated by spaces. Enter up to 30 requests, one per line. A vertical bar also separates requests. Korean examples include “A02 L 두 장으로” and “소라 한 장 추가”; English examples include “A01 change to XL”, “A02 add 2”, “A03 remove 1” and “A01 +1”. Leading messenger timestamps such as “[10:42 AM] ”, “[오후 3:15] ” or “10:42 ” and sender prefixes such as “Sarah: ” are stripped before matching. The parser supports a limited Korean and English vocabulary. Resolve holds in the input or with the candidate buttons and reanalyze. Editing input clears approvals.
- The browser parses CSV with Papa Parse and validates with Zod. Local rules resolve identity and quantities, group conflicting requests, and calculate proposed rows. Always check against the source text. Ambiguity detection is incomplete. There is no inventory check or database. **50건 실전 난장판 시연** (50-Order Chaos Demo) loads a 50-order sheet with a 15-line mixed Korean/English messenger thread to exercise holds, duplicates and safety nets end to end.
- After analysis, a **Nexus 텔레메트리** bar shows the Nexus response time, auto suggestions, safety-net holds and preserved original rows. In Freeform mode, original pasted lines that Nexus ignored as greetings or non-order chat are listed transparently in a collapsible **무시된 잡담/비주문 줄 N건 (클릭해 확인)** section (Ignored non-order chat), and the ignored count is recorded in the audit report — no silent drops.
- Optional **Nexus AI 교차 검토** checks local proposals. Before starting the server, set ORDERPATCH_NEXUS_KEY in the server environment using your own eligible Nexus credential. Keep keys out of source control. This mode consumes inference allowance. Use synthetic data for evaluation.
- The local Next.js route sends data to Fireworks Nexus Auto with Fireworks-only provider routing (Open weights only) in two optional modes, and only when the user enables AI review. **Cross-check**: only the change expression tokens (Korean/English change wording, sizes and quantities) and the old size and quantity of each proposed row. **Freeform** (AI 대화 정리 / AI tidy chat, or when local rules cannot parse a request): the pasted conversation text and allowed size labels derived from the CSV (`rawText`, `knownSizes`). Neither mode sends the order CSV or its name/order ID columns (in Freeform mode, anything the user themselves typed into the pasted conversation is part of `rawText`). The route validates the returned array or lines and holds disagreements. Invalid responses and timeouts stop the batch. This loopback service has no user authentication. Do not publish it with a shared credential.

## Verification

    npm test
    node tools/evaluate.mjs
    python tools/score.py predictions.csv

`npm test` passes **105/105** and covers the rule engine (Korean and English requests, messenger timestamps and sender prefixes, holds), order matching, and simulated DOM workflows: upload, approval, CSV export, undo, request failure, candidate resolution that keeps existing approvals, audit report download, and the KO/EN toggle with the English example. The independent scorer checks requests against a fresh copy of the same five synthetic orders. On the 30 development examples, `evaluate.mjs` + `score.py` reports **20/20** exact normal proposals and **0/10** unsafe or invalid reviews. These cases informed development; they do not establish real-world accuracy or time savings. For a live synthetic check with the configured server on port 3217, run **node tools/smoke.mjs**. This uses Nexus and compares four proposals, one ambiguous name and an exported CSV.

## Buildathon disclosure

Built during the December 2026 buildathon. Fireworks Nexus Auto (Open weights only, Fireworks-only routing) was used through Claude Code for development: it generated the first matching function and a Korean quantity classifier draft, which the team adapted (counter and direction logic) and validated. DeepSeek assisted with public rules research. Astra assisted with planning, implementation, UI, tests and documentation. Product runtime inference is separate: in the app, Fireworks Nexus Auto is called only for the optional cross-check and the optional Freeform conversation extraction; all other analysis, English and messenger preprocessing, the UI and the audit report run locally without a key. Dependencies and versions are in package-lock.json. All bundled orders and messages are fictional. Dashboard evidence stays private.


## Reproducible Ablation Benchmark

Run `node --import tsx tools/benchmark.mjs` (with the local server running on port 3217 for live Nexus timing). This is a reproducible synthetic and live-API ablation benchmark on a single synthetic scenario, not a multi-human field study. The script loads the same `CHAOS_CSV` / `CHAOS_MESSAGES` scenario and independent `CHAOS_GROUND_TRUTH` that the UI demo uses, runs Regex-only and OrderPatch Hybrid (live Fireworks Nexus Auto freeform + deterministic guardrail) on that identical 50-order / 15-line input, and computes every reported metric (`wrongProposals`, `missedValid`, `missedHolds`, `unnecessaryHolds`, `humanReviewNeeded`, `csvMismatches`) from the actual results — no performance numbers are hardcoded in the benchmark or the README. `missedValid` counts a valid request that produced neither a proposal nor a hold, `missedHolds` counts a risky hold request that was dropped entirely without a hold, and `humanReviewNeeded` counts each held change and each silently missed request once (no double counting).

Measured on that single 50-row / 15-line synthetic scenario (no hardcoding):

| Mode | Latency | wrongProposals | missedValid | missedHolds | unnecessaryHolds | humanReviewNeeded | csvMismatches |
|---|---:|---:|---:|---:|---:|---:|---:|
| Regex-only | 4 ms | 0 | 0 | 0 | 5 | 10 | 1 |
| OrderPatch Hybrid (Fireworks Nexus Auto + Deterministic Guardrail) | 2,938 ms | 0 | 0 | 1 | 0 | 5 | 0 |

These figures come from that single synthetic scenario only and are not a multi-human field measurement: Regex-only needed human review on 10 items and produced 1 CSV mismatch, while OrderPatch Hybrid needed review on 5 items (4 holds plus 1 risky request dropped without a hold), with 0 wrong proposals and all 50 exported rows matching exactly. No human-work-time savings claim is made.
