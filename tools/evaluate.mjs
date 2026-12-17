import { readFileSync, writeFileSync } from "node:fs";
import Papa from "papaparse";
import { parseOrders } from "../lib/csv.ts";
import { analyze } from "../lib/reconcile.ts";
const rows = parseOrders(readFileSync("samples/orders.csv", "utf8"));
const cases = Papa.parse(readFileSync("samples/cases.csv", "utf8"), {
  header: true,
  skipEmptyLines: true,
}).data;
const results = cases.map(({ id, message }) => {
  const changes = analyze(rows, message);
  const a = changes.length === 1 ? changes[0].after : null;
  return {
    id,
    decision: a ? "propose" : "review",
    order_id: a?.order_id ?? "",
    size: a?.size ?? "",
    qty: a?.qty ?? "",
  };
});
writeFileSync(process.argv[2] || "predictions.csv", Papa.unparse(results));
