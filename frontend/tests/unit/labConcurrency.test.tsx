import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearAuthSession, setAuthSession } from "../../src/lib/authStore";
import { LabConcurrencyPage } from "../../src/pages/LabConcurrencyPage";

describe("LabConcurrencyPage overselling prevention", () => {
  afterEach(() => {
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it("reports accepted, confirmed, and OUT_OF_STOCK rejections accurately under contention", async () => {
    const user = userEvent.setup();
    setAuthSession({
      token: "dummy.jwt.token",
      id: 2,
      email: "buyer@example.test",
      role: "customer",
    });

    let checkoutCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/v1/products?")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 1,
                name: "Flash 1",
                category: "electronics",
                price: 10000,
                available: 5,
              },
            ],
            page: 1,
            limit: 10,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/v1/products/1") {
        return new Response(
          JSON.stringify({
            id: 1,
            name: "Flash 1",
            category: "electronics",
            price: 10000,
            available: checkoutCalls > 0 ? 0 : 5,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/v1/checkout") {
        checkoutCalls++;
        if (checkoutCalls <= 5) {
          return new Response(
            JSON.stringify({
              id: 500 + checkoutCalls,
              status: "PENDING",
              replayed: false,
            }),
            { status: 202, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "OUT_OF_STOCK" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "/api/v1/orders/501") {
        return Response.json({ id: 501, status: "CONFIRMED" });
      }
      if (url.startsWith("/api/v1/orders?")) {
        return new Response(
          JSON.stringify({
            // Newer purchases have pushed 501 off the first page.
            items: Array.from({ length: 100 }, (_, i) => 601 - i).map((id) => ({
              id,
              productId: 1,
              quantity: 1,
              unitPrice: 10000,
              status: "CONFIRMED",
              createdAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
            })),
            page: 1,
            limit: 100,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <LabConcurrencyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText(/Overselling contention active/i);
    await user.click(screen.getByRole("button", { name: /^10$/ }));
    const qtyInput = screen.getByLabelText(/Quantity per Request/i);
    await user.clear(qtyInput);
    await user.type(qtyInput, "1");

    await user.click(
      screen.getByRole("button", { name: /Run 10 Concurrent Checkouts/i }),
    );

    await waitFor(() => {
      expect(screen.getByText("5 accepted / 10 attempted")).toBeInTheDocument();
    });
    expect(screen.getByText("OUT_OF_STOCK: 5")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText("CONFIRMED")).toHaveLength(5);
    }, { timeout: 3000 });
  });
});
