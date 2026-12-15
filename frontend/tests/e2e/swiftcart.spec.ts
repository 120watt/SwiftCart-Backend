import { expect, test } from "@playwright/test";

test.describe("SwiftCart Frontend + Live Backend E2E", () => {
  test("full storefront workflow: register, search, cart, direct checkout, order tracking", async ({
    page,
  }) => {
    await page.goto("/products");

    // 1. Register a fresh synthetic customer
    await page.getByRole("link", { name: /Sign In \/ Register/i }).click();
    await expect(page).toHaveURL(/\/account/);
    await page
      .getByRole("button", { name: /Create & Sign In Synthetic Customer/i })
      .click();
    await expect(page.getByText(/Active Session/i)).toBeVisible();

    // 2. Search products, filter, inspect details
    await page.getByRole("link", { name: "Products" }).click();
    await page.getByPlaceholder("e.g. Flash or Product 6").fill("Flash 2");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByRole("link", { name: "Flash 2" })).toBeVisible();

    // 3. Add to cart and manage cart quantities
    await page.getByLabel("Quantity for Flash 2").fill("2");
    await page.getByRole("button", { name: "Add to Cart" }).first().click();
    await expect(page.getByText(/Added 2 unit\(s\) of product #2/i)).toBeVisible();

    await page.getByRole("link", { name: "View cart" }).click();
    await expect(page).toHaveURL(/\/cart/);
    await expect(page.getByRole("link", { name: "Flash 2" })).toBeVisible();
    await page.getByLabel("Increase quantity for Flash 2").click();
    await expect(page.getByText("₹300.00").first()).toBeVisible();

    // 4. Direct single-product checkout from Cart item
    await page.getByRole("button", { name: "Checkout Item" }).click();
    await expect(
      page.getByRole("heading", { name: /Direct Single-Product Checkout/i }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Confirm Purchase/i }).click();
    await expect(page.getByText(/HTTP 202 Accepted/i)).toBeVisible();

    // 5. Track order until terminal CONFIRMED
    await page.getByRole("link", { name: /Track Order #/i }).click();
    await expect(page).toHaveURL(/\/orders\?selected=/);
    await expect(
      page.getByText("Terminal state — polling stopped"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("CONFIRMED").first()).toBeVisible();

    // 6. Verify Flash Sale Lab Idempotency & Conflict
    await page.getByRole("link", { name: "Idempotency" }).click();
    await page
      .getByRole("button", { name: /Submit Twice \(Initial \+ Replay\)/i })
      .click();
    await expect(page.getByText(/Idempotency verified:/i)).toBeVisible();

    await page
      .getByRole("button", { name: /3\. Test Changed Payload/i })
      .click();
    await expect(page.getByText("IDEMPOTENCY_CONFLICT")).toBeVisible();

    // 7. Verify Flash Sale Lab Concurrency (safe 10-request burst on Flash 2)
    await page.getByRole("link", { name: /Concurrency & Oversell/i }).click();
    const select = page.getByLabel("Target Demo Product");
    await select.selectOption("2");
    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByLabel("Quantity per Request (1–10)").fill("1");
    await page
      .getByRole("button", { name: /Run 10 Concurrent Checkouts/i })
      .click();
    await expect(
      page.getByText("10 accepted / 10 attempted"),
    ).toBeVisible({ timeout: 15_000 });

    // 8. Verify Request Inspector recorded non-secret payloads
    await page.getByRole("link", { name: "Request Inspector" }).click();
    await expect(page.getByText("/api/v1/checkout").first()).toBeVisible();

    // 9. Verify Engineering Console Live & Benchmarks
    await page.getByRole("link", { name: /Live Health & Metrics/i }).click();
    await expect(page.getByText("API HTTP Liveness")).toBeVisible();
    await expect(page.getByText("HEALTHY").first()).toBeVisible();

    await page.getByRole("link", { name: /Benchmark Explorer/i }).click();
    await expect(page.getByText("910,019 rows")).toBeVisible();
    await expect(page.getByText("1797312585546")).toBeVisible();
  });

  test("handles backend unavailable state cleanly and works on mobile viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/v1/products*", (route) =>
      route.abort("connectionrefused"),
    );
    await page.goto("/products");
    await expect(page.getByRole("alert")).toContainText("BACKEND_UNREACHABLE");

    // Keyboard focus & mobile menu toggle
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(
      page.getByRole("navigation", { name: "Main navigation" }),
    ).toBeVisible();
  });
});
