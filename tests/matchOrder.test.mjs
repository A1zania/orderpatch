import { test } from "node:test";
import assert from "node:assert/strict";
import { matchOrder } from "../lib/matchOrder.ts";
const orders = Object.freeze([
  Object.freeze({ order_id: "A01", name: "민지" }),
  Object.freeze({ order_id: "A02", name: "준호" }),
  Object.freeze({ order_id: "A03", name: "민지" }),
]);
for (const [label, request, expected] of [
  ["unique", { name: " 준호 " }, "A02"],
  ["ambiguous", { name: "민지" }, null],
  ["disambiguate", { name: "민지", order_id: " A03 " }, "A03"],
  ["conflict", { name: "준호", order_id: "A01" }, null],
  ["unknown", { order_id: "A99" }, null],
  ["empty", {}, null],
  ["blank supplied", { order_id: "A01", name: " " }, null],
  ["id only", { order_id: "A01" }, "A01"],
])
  test(label, () => assert.equal(matchOrder(orders, request), expected));
test("duplicate IDs", () => {
  const rows = [...orders, { order_id: " A02 ", name: "지우" }];
  assert.equal(matchOrder(rows, { name: "준호" }), null);
  assert.equal(matchOrder(rows, { order_id: "A02", name: "준호" }), null);
});
test("blank source ID", () =>
  assert.equal(
    matchOrder([{ order_id: " ", name: "지우" }], { name: "지우" }),
    null,
  ));
