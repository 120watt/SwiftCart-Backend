import { expect, test } from "vitest";
import { replay } from "../../src/checkout.js";
const row = {
  id: 7,
  status: "CONFIRMED",
  product_id: 4,
  quantity: 2,
  unit_price: 1200,
};
test("same order returns the durable identity and latest state", () => {
  expect(replay(row, 4, 2, 1200)).toEqual({
    id: 7,
    status: "CONFIRMED",
    replayed: true,
  });
});
test.each([
  [3, 2, 1200],
  [4, 3, 1200],
  [4, 2, 1199],
])(
  "changed product, quantity or amount conflicts (%d %d %d)",
  (product, qty, price) => {
    expect(() => replay(row, product, qty, price)).toThrow(
      "IDEMPOTENCY_CONFLICT",
    );
  },
);
