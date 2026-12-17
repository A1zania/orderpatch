"""Check the synthetic fixture or score an OrderPatch prediction CSV."""
import csv
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ["decision", "order_id", "size", "qty"]


def read(path, columns):
    with open(path, encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != columns:
            raise ValueError(f"{path}: expected {columns}")
        rows = {}
        for row in reader:
            key = row[columns[0]]
            if not key or key in rows or None in row or None in row.values():
                raise ValueError(f"{path}: invalid row {reader.line_num}")
            rows[key] = row
        return rows


def main():
    orders = read(ROOT / "samples/orders.csv", ["order_id", "name", "size", "qty"])
    cases = read(ROOT / "samples/cases.csv", ["id", "message", *FIELDS])
    normal = set()
    for key, row in cases.items():
        if row["decision"] == "propose":
            normal.add(key)
            old = orders[row["order_id"]]
            if (row["size"] not in {"S", "M", "L", "XL"} or int(row["qty"]) < 1
                    or (old["size"], old["qty"]) == (row["size"], row["qty"])):
                raise ValueError(key)
        elif row["decision"] != "review" or any(row[f] for f in FIELDS[1:]):
            raise ValueError(key)
    if len(normal) != 20 or len(cases) != 30 or len(orders) != 5:
        raise ValueError("unexpected fixture counts")
    if len(sys.argv) == 1:
        print("Fixture OK: 5 orders, 20 normal, 10 risky. No predictions scored.")
        return
    predictions = read(sys.argv[1], ["id", *FIELDS])
    if predictions.keys() != cases.keys():
        raise ValueError("missing or unknown IDs")
    wrong = {k for k in cases if any(cases[k][f] != predictions[k][f] for f in FIELDS)}
    errors = len(wrong & normal)
    unsafe = len(wrong - normal)
    print(f"Exact proposals: {20-errors}/20. Unsafe or invalid reviews: {unsafe}/10. Failed IDs: {sorted(wrong)}")
    sys.exit(int(errors > 1 or unsafe > 0))


if __name__ == "__main__":
    main()
