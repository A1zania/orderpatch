export function matchOrder(
  orders: readonly { order_id: string; name: string }[],
  request: { order_id?: string; name?: string },
): string | null {
  const rawId: unknown = request.order_id;
  const rawName: unknown = request.name;

  if (rawId === undefined && rawName === undefined) return null;
  if (rawId !== undefined && typeof rawId !== "string") return null;
  if (rawName !== undefined && typeof rawName !== "string") return null;

  const id = rawId === undefined ? "" : String(rawId).trim();
  const name = rawName === undefined ? "" : String(rawName).trim();

  if (rawId !== undefined && id === "") return null;
  if (rawName !== undefined && name === "") return null;
  if (id === "" && name === "") return null;

  const sanitized = orders.map((order) => ({
    order_id:
      typeof order.order_id === "string"
        ? order.order_id.trim()
        : String(order.order_id),
    name:
      typeof order.name === "string" ? order.name.trim() : String(order.name),
  }));

  if (id !== "") {
    const withId = sanitized.filter((order) => order.order_id === id);
    if (withId.length !== 1) return null;
    if (name !== "" && withId[0].name !== name) return null;
    return withId[0].order_id;
  }

  const withName = sanitized.filter((order) => order.name === name);
  if (withName.length !== 1) return null;

  const matchedId = withName[0].order_id;
  if (!matchedId) return null;
  if (sanitized.filter((order) => order.order_id === matchedId).length !== 1)
    return null;

  return matchedId;
}
