# OrderPatch — Turn Messy Chats into Verified Data Changes

![Tests](https://img.shields.io/badge/tests-113%2F113%20passing-046c4e)
![Next.js](https://img.shields.io/badge/Next.js-16.5-111815)
![Fireworks Nexus](https://img.shields.io/badge/Fireworks%20Nexus-Open%20Weights-ff6b00)
![License](https://img.shields.io/badge/license-MIT-4b5c53)

**[Try OrderPatch at https://orderpatch.vercel.app](https://orderpatch.vercel.app)** · No sign-in or API key required.

A message says “민지 L로 변경” (“Change Minji to size L”). Two customers are named Minji. One ordered three shirts, the other just one. OrderPatch holds the request until you identify the right order, then asks for approval before changing the exported sheet.

## Try the public demo

The page opens in English with **50 orders and 6 messages** already analyzed in your browser. Five changes are ready for review. The Minji request is on hold.

1. Suppose Minji confirms her order number is **C16**. Select **C16 (XL·1p)** on the first card.
2. Check that one XL shirt would become one L. Click **Approve** on C16 only.
3. Click **Save approved CSV**. The file contains all 50 rows. Only C16 changes and the other **49 rows stay unchanged**, including C06. **Save audit report** records the original message and the approved change.

![OrderPatch showing five proposals and the Minji hold with C06 and C16 as candidates](docs/screenshot.png)

## Where AI fits

The public walkthrough uses local rules. **50-Order Chaos Demo** loads a separate **15-line** Korean and English thread on the same 50 orders. It includes small talk, cancellations and ambiguous quantities. In the local build you can enable Fireworks Nexus Auto to extract requests and cross-check proposed changes. The [benchmark](#reproducible-ablation-benchmark) compares both approaches on this longer thread.

```mermaid
flowchart LR
  A["Chat"] --> B["Local rules"]
  A --> C["Optional Nexus extraction"]
  C --> B
  D["Order CSV"] --> B
  B --> E["Review proposals and holds"]
  E --> F["Approved CSV and audit report"]
```

If Nexus rewrites a name-only request as `C16 L로 변경`, OrderPatch checks the original text for that order ID. An unsupported ID cannot produce an approvable change. When the original message identifies two possible orders, the reviewer can select one without losing earlier approvals. Selecting a candidate and approving a change are separate actions.

## Run locally

Use Node.js 22.24.0 with npm 10 or newer. Python 3.12 is only needed for the independent CSV scorer.

    npm ci
    npm test
    npm run build
    npm start -- --port 3217

Open http://127.0.0.1:3217 and click **예시로 시작하기** (Start with sample), then **변경 요청 분석** (Analyze change requests). The default workflow needs no key. Leave **민지 L로 변경** on hold because A01 and A03 share that name, or click the **A03** candidate button on that card to turn the hold into a proposal for A03 while keeping any existing approval. Approve **A01 민지 XL 한 장으로**, inspect the preview, and click **승인본 CSV 저장**. A01 should be XL × 1 and all other rows should match the input. **취소** reverses an approval before export. **감사 리포트 저장** (Save audit report) downloads `orderpatch-audit.txt` with the approved changes, source quotes, holds and candidates.

Use the **KO / EN** toggle in the header to switch the interface between Korean and English. **Load English Example** loads a small English order sheet and English messages (including a messenger timestamp and sender prefix) and switches the interface to English.

To reproduce the public walkthrough, set `NEXT_PUBLIC_PUBLIC_DEMO=1` before building. This hides the AI switch and pins the Minji card to the top of the six-message example. Loading another file or editing the messages hides the walkthrough. Leave the variable unset for the local Nexus workflow.

## Input and trust boundaries

- **Orders.** Use a UTF-8 CSV with 1–2,000 unique orders, up to 500 KB. See [the sample CSV](samples/orders.csv). The browser uses Papa Parse and Zod. Korean and English headers such as 주문번호/이름/사이즈/수량 and id/customer/size/quantity are mapped automatically. Extra columns such as color or notes are preserved on export.
- **Values.** Use Latin or numeric order IDs, Korean or Latin names and integer quantities from 1 to 9,999. S, M, L and XL are always available. Each extended size (XS, XXL, 2XL or 3XL) is available only if it appears in the imported sheet.
- **Requests.** Enter up to 30 messages, separated by newlines or vertical bars. Begin with an ID, a name or both. Try `A02 L 두 장으로`, `소라 한 장 추가`, `A01 change to XL`, `A02 add 2`, `A03 remove 1` or `A01 +1`. The parser recognizes common timestamps and sender prefixes such as `[10:42 AM] Sarah:` and `[오후 3:15]`.
- **Review.** The browser matches orders, calculates changes and flags conflicting requests. Check proposals against the original messages. Vocabulary and ambiguity detection are limited. There is no inventory check or database. Editing input clears approvals and requires another analysis.

### Optional Nexus review

Set `ORDERPATCH_NEXUS_KEY` in the local server environment before starting the server, then enable **Nexus AI cross-check**. This consumes inference allowance. Use synthetic data, keep credentials out of source control and keep the unauthenticated server on loopback.

The Next.js route uses Fireworks Nexus Auto with Fireworks-only routing and open weights. The order CSV stays in the browser. What the model receives depends on the action.

| Action | Data sent to Nexus |
|---|---|
| Cross-check | Change expression tokens plus the previous size and quantity of each proposal |
| AI tidy chat (Freeform) or automatic fallback for unsupported wording | Pasted conversation text, including any names or IDs in it, plus allowed size labels |

Invalid responses and timeouts stop the batch. Disagreements go on hold. Expand **Ignored non-order chat** to check for missed requests. Its count appears in the audit report. On larger screens the telemetry bar also shows response time, suggestions, holds and preserved rows.

## Verification

    npm test
    node tools/evaluate.mjs
    python tools/score.py predictions.csv

The **113 tests** cover matching, Korean and English requests, cancellations, invented order IDs, approvals, undo, CSV export, audit reports and switching languages. The public walkthrough test compares every exported row with the original sheet and checks that only C16 changes.

On 30 synthetic development examples, the independent scorer reports **20/20 exact proposals** and **0/10 unsafe or invalid reviews**. These examples informed development. They do not measure real-world accuracy or time saved.

For a live synthetic check, run `node tools/smoke.mjs` with a configured local server on port 3217. This uses Nexus and checks four proposals, one ambiguous name and the exported CSV.

## Buildathon disclosure

Built during the December 2026 buildathon. We used Claude Code with Fireworks Nexus Auto (open weights, Fireworks-only routing) to draft the first order-matching function and a Korean quantity classifier. We adapted the counter and direction logic and tested the results. DeepSeek assisted with public rules research, order ID validation, regression tests and demo documentation. Astra assisted with planning, implementation, UI, tests and documentation.

In the app, only the optional Freeform and cross-check modes call Nexus. All bundled data is fictional. Dashboard evidence stays private. See [the lockfile](package-lock.json) for dependencies and versions.

## Reproducible Ablation Benchmark

Run `node --import tsx tools/benchmark.mjs` with Nexus configured on the local server at port 3217. The script compares local rules with Fireworks Nexus Auto extraction followed by the same rules. Both modes use the 50 orders and **15 chat lines** from [the chaos scenario](lib/chaosScenario.ts). The script compares proposals and round-tripped CSV rows with independent expected outcomes.

`missedValid` counts valid requests that produced neither a correct proposal nor a hold. `missedHolds` counts risky requests that were skipped entirely. `humanReviewNeeded` counts held and missed requests once each.

A previous run on this synthetic thread produced the following results. Live model output and latency can vary.

| Mode | Latency | wrongProposals | missedValid | missedHolds | unnecessaryHolds | humanReviewNeeded | csvMismatches |
|---|---:|---:|---:|---:|---:|---:|---:|
| Regex-only | 4 ms | 0 | 0 | 0 | 5 | 10 | 1 |
| OrderPatch Hybrid (Fireworks Nexus Auto + Deterministic Guardrail) | 2,938 ms | 0 | 0 | 1 | 0 | 5 | 0 |

In that run the hybrid workflow matched all 50 expected CSV rows, but it missed one risky request. The five items needing review include four holds and that missed request. This benchmark does not measure human work time.
