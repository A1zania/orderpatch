import { parseOrders, toCSV } from "../lib/csv.ts";
import { analyze, applyOrders, crossCheck } from "../lib/reconcile.ts";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:3217";
const orders = parseOrders(await (await fetch(origin + "/orders.csv")).text());
const changes = analyze(
  orders,
  "A01 민지 XL 한 장으로\n준호 두 장으로 부탁해요\n민지 L로 변경\n소라 하나 더 추가요\n지우 S로요",
);
const inputs = changes
  .filter((c) => c.after)
  .map((c) => ({ size: c.before.size, qty: c.before.qty, tokens: c.tokens }));
const res = await fetch(origin + "/api/extract", {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify(inputs),
});
assert.equal(res.status, 200);
const decisions = crossCheck(changes, await res.json());
console.log(decisions.map((c) => c.reason || "matched"));
assert.equal(decisions.filter((c) => c.after).length, 4);
const result = parseOrders(toCSV(applyOrders(orders, decisions, [0, 2])));
assert.deepEqual(result, [
  { ...orders[0], size: "XL", qty: 1 },
  ...orders.slice(1),
]);
assert.deepEqual(applyOrders(orders, decisions, []), orders);
console.log("Nexus, approval, CSV round trip and undo OK");
