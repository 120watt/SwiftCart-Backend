import { expect, test } from "@playwright/test";

test.describe("SwiftCart Frontend + Live Backend E2E", () => {
  test("full storefront, cart, checkout, order lifecycle, lab, and console verification", async ({
    page,
  }) => {
    await page.goto("/products");

    // 1. Register and sign in synthetic customer, verify logout & invalid login error
    await page.getByRole("link", { name: /Sign In \/ Register/i }).click();
    await expect(page).toHaveURL(/\/account/);
    await page
      .getByRole("button", { name: /Create & Sign In Synthetic Customer/i })
      .click();
    await expect(page.getByText(/Active Session/i)).toBeVisible();

    await page.getByRole("button", { name: "Sign Out" }).click();
    await expect(
      page.getByText(/Signed out\. In-memory bearer token cleared\./i),
    ).toBeVisible();

    // Test invalid credentials error rendering
    await page.getByLabel("Email").fill("nonexistent-e2e@example.test");
    await page
      .getByLabel(/Password \(8\+ chars/i)
      .fill("wrong-password-1234");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole("alert")).toContainText("INVALID_LOGIN");

    // Sign in fresh synthetic customer for remainder of test
    await page
      .getByRole("button", { name: /Create & Sign In Synthetic Customer/i })
      .click();
    await expect(page.getByText(/Active Session/i)).toBeVisible();

    // 2. Search products, filter by category, inspect product detail
    await page.getByRole("link", { name: "Products" }).click();
    await page.getByPlaceholder("e.g. Flash or Product 6").fill("Flash 2");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByRole("link", { name: "Flash 2" })).toBeVisible();
    await page.getByRole("link", { name: "Details" }).first().click();
    await expect(page).toHaveURL(/\/products\/2/);
    await expect(
      page.getByText(/Indicative \(Redis product cache TTL 5s\)/i),
    ).toBeVisible();

    // 3. Add to cart, update cart, checkout item (verifying cart stays unchanged)
    await page.getByRole("link", { name: "Products" }).click();
    await page.getByPlaceholder("e.g. Flash or Product 6").fill("Flash 2");
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByLabel("Quantity for Flash 2").fill("2");
    await page.getByRole("button", { name: "Add to Cart" }).first().click();
    await expect(
      page.getByText(/Added 2 unit\(s\) of product #2/i),
    ).toBeVisible();

    await page.getByRole("link", { name: "View cart" }).click();
    await expect(page).toHaveURL(/\/cart/);
    await expect(page.getByRole("link", { name: "Flash 2" })).toBeVisible();
    await page.getByLabel("Increase quantity for Flash 2").click();
    await expect(page.getByText("₹300.00").first()).toBeVisible();

    // Open checkout modal and verify Escape closes it cleanly, then reopen and purchase
    await page.getByRole("button", { name: "Checkout Item" }).click();
    await expect(
      page.getByRole("heading", { name: /Direct Single-Product Checkout/i }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("heading", { name: /Direct Single-Product Checkout/i }),
    ).toBeHidden();

    await page.getByRole("button", { name: "Checkout Item" }).click();
    await page.getByRole("button", { name: /Confirm Purchase/i }).click();
    await expect(page.getByText(/HTTP 202 Accepted/i)).toBeVisible();

    // 4. Track order until terminal CONFIRMED and confirm cart remained intact
    await page.getByRole("link", { name: /Track Order #/i }).click();
    await expect(page).toHaveURL(/\/orders\?selected=/);
    await expect(
      page.getByText("Terminal state — polling stopped"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("CONFIRMED").first()).toBeVisible();

    await page.getByRole("link", { name: "Cart" }).click();
    await expect(page.getByRole("link", { name: "Flash 2" })).toBeVisible();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText(/Your cart is empty\./i)).toBeVisible();

    // 5. Verify Flash Sale Lab Idempotency & Conflict
    await page.getByRole("link", { name: "Idempotency" }).click();
    await page
      .getByRole("button", { name: /Submit Twice \(Initial \+ Replay\)/i })
      .click();
    await expect(page.getByText(/Idempotency verified:/i)).toBeVisible();

    await page
      .getByRole("button", { name: /3\. Test Changed Payload/i })
      .click();
    await expect(page.getByText("IDEMPOTENCY_CONFLICT")).toBeVisible();

    // 6. Verify Flash Sale Lab Async Lifecycle trace
    await page.getByRole("link", { name: /Async & Recovery/i }).click();
    await page
      .getByRole("button", { name: /Run Async Lifecycle Trace/i })
      .click();
    await expect(page.getByText("HTTP 202 Accepted")).toBeVisible();
    await expect(page.getByText(/Observed state CONFIRMED/i)).toBeVisible({
      timeout: 15_000,
    });

    // 7. Verify Flash Sale Lab Concurrency (safe 10-request burst on Flash 2)
    await page.getByRole("link", { name: /Concurrency & Oversell/i }).click();
    await page.getByLabel("Target Demo Product (Preset)").selectOption("2");
    await page.getByRole("button", { name: /^10$/ }).click();
    await page.getByLabel("Quantity per Request (1–10)").fill("1");
    await page
      .getByRole("button", { name: /Run 10 Concurrent Checkouts/i })
      .click();
    await expect(
      page.getByText("10 accepted / 10 attempted"),
    ).toBeVisible({ timeout: 15_000 });

    // 8. Verify Request Inspector redacts passwords/tokens & supports Escape close
    await page.getByRole("button", { name: /Inspector \(/i }).click();
    await expect(
      page.getByRole("dialog", { name: "API Request Inspector" }),
    ).toBeVisible();
    const drawerText = await page
      .getByRole("dialog", { name: "API Request Inspector" })
      .textContent();
    expect(drawerText).not.toContain("wrong-password-1234");
    expect(drawerText).toContain("[REDACTED]");
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "API Request Inspector" }),
    ).toBeHidden();

    // 9. Verify Engineering Console Live Health & Benchmarks
    await page.getByRole("link", { name: /Live Health & Metrics/i }).click();
    await expect(page.getByText("API HTTP Liveness")).toBeVisible();
    await expect(page.getByText("HEALTHY").first()).toBeVisible();

    await page.getByRole("link", { name: /Benchmark Explorer/i }).click();
    await expect(page.getByText("910,019 rows")).toBeVisible();
    await expect(page.getByText("29 / 29 passed")).toBeVisible();
    await expect(page.getByText(/1797312585546/).first()).toBeVisible();

    // 10. Verify /prom proxy rejects non-allowlisted paths
    const forbiddenProm = await page.request.get("/prom/api/v1/status/config");
    expect(forbiddenProm.status()).toBe(403);
    for (const path of ["/prom-extra/api/v1/query", "/prom/api/v1/%71uery",
      "/prom/api/v1/%252e%252e/config", "/prom//api/v1/query"]) {
      expect((await page.request.get(path)).status()).toBe(403);
    }
    expect((await page.request.post("/prom/api/v1/query")).status()).toBe(403);
  });

  test("handles backend unavailable, metrics unavailable, and responsive viewports", async ({
    page,
  }) => {
    // Backend unavailable state on /products
    await page.route("**/api/v1/products*", (route) =>
      route.abort("connectionrefused"),
    );
    await page.goto("/products");
    await expect(page.getByRole("alert")).toContainText("BACKEND_UNREACHABLE");
    await page.unroute("**/api/v1/products*");

    // Metrics unavailable state on /console/live
    await page.route("**/prom/**", (route) =>
      route.fulfill({ status: 502, body: "Bad Gateway" }),
    );
    await page.goto("/console/live");
    await expect(page.getByText(/Metrics unavailable:/i)).toBeVisible();
    await page.unroute("**/prom/**");

    // Responsive viewports: 1440px, 1024px, 768px, 390px without horizontal overflow
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto("/products");
      await expect(page.getByRole("link", { name: "Flash 1" })).toBeVisible();
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);
    }

    // Mobile nav drawer toggle at 390px
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(
      page.getByRole("navigation", { name: "Main navigation" }),
    ).toBeVisible();
  });

  test("controlled 50-attempt limited-stock overselling test when QA_LIMITED_PRODUCT_ID is set", async ({
    page,
  }) => {
    const productId = process.env.QA_LIMITED_PRODUCT_ID;
    test.skip(!productId, "Set QA_LIMITED_PRODUCT_ID to run destructive 10-unit depletion check");

    const id = Number(productId);
    expect(Number.isSafeInteger(id) && id > 0).toBe(true);
    const fixture = await page.request.get("/api/v1/products/" + id);
    expect(fixture.ok()).toBe(true);
    expect((await fixture.json()).available).toBe(10);
    await page.goto("/lab/concurrency");
    await page.getByLabel("Target Product ID").fill(productId!);
    await expect(page.getByText(/Overselling contention active/i)).toBeVisible();

    // Provision 5 pre-authenticated synthetic accounts in the pool (10 auth requests <= 30/min limit)
    await page
      .getByRole("button", { name: /Provision up to 5 accounts/i })
      .click();
    await expect(
      page.getByText("5 ready customer account(s) in memory"),
    ).toBeVisible({ timeout: 20_000 });
    await page.getByLabel(/Pre-authenticated synthetic pool/i).check();

    await page.getByRole("button", { name: /^50$/ }).click();
    await page.getByLabel("Quantity per Request (1–10)").fill("1");
    await page
      .getByRole("button", { name: /Run 50 Concurrent Checkouts/i })
      .click();

    await expect(page.getByText("10 accepted / 50 attempted")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("OUT_OF_STOCK: 40")).toBeVisible();
    await expect(page.getByText("Unexpected errors: 0")).toBeVisible();
    await expect(page.getByText("Unique order IDs: 10")).toBeVisible();
    await expect(
      page.locator("tbody .badge", { hasText: "CONFIRMED" }),
    ).toHaveCount(10, {
      timeout: 15_000,
    });


    // Repeat run on depleted product should report 0 accepted and clear depletion notice
    await expect(page.getByText(/currently has 0 available units/i)).toBeVisible({
      timeout: 10_000,
    });
    await page
      .getByRole("button", { name: /Run 50 Concurrent Checkouts/i })
      .click();
    await expect(page.getByText("0 accepted / 50 attempted")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("OUT_OF_STOCK: 50")).toBeVisible();
  });
});
