import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CheckoutDialog } from "../../src/components/CheckoutDialog";
import { clearAuthSession, setAuthSession } from "../../src/lib/authStore";
import { ConsoleBenchmarksPage } from "../../src/pages/ConsoleBenchmarksPage";
import { ConsoleLivePage } from "../../src/pages/ConsoleLivePage";

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("CheckoutDialog idempotent retry & Console views", () => {
  afterEach(() => {
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it("locks Idempotency-Key and payload on 503 and reuses them on retry", async () => {
    const user = userEvent.setup();
    setAuthSession({
      token: "dummy.jwt.token",
      id: 42,
      email: "tester@example.test",
      role: "customer",
    });

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "SERVICE_UNAVAILABLE" }), {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "X-Request-Id": "req-fail",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 777, status: "PENDING", replayed: false }),
          {
            status: 202,
            headers: {
              "Content-Type": "application/json",
              "X-Request-Id": "req-ok",
            },
          },
        ),
      );

    wrap(
      <CheckoutDialog
        product={{
          id: 2,
          name: "Flash 2",
          category: "home",
          price: 10000,
          available: 50,
        }}
        initialQuantity={2}
        onClose={() => {}}
      />,
    );

    const submitBtn = screen.getByRole("button", { name: /Confirm Purchase/i });
    await user.click(submitBtn);

    await screen.findByText("SERVICE_UNAVAILABLE");
    const retryBtn = screen.getByRole("button", {
      name: /Retry Same Key & Payload/i,
    });
    await user.click(retryBtn);

    await screen.findByRole("link", { name: /Track Order #777/i });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstHeaders = fetchMock.mock.calls[0][1]?.headers as Record<
      string,
      string
    >;
    const secondHeaders = fetchMock.mock.calls[1][1]?.headers as Record<
      string,
      string
    >;
    expect(firstHeaders["Idempotency-Key"]).toBe(
      secondHeaders["Idempotency-Key"],
    );
    expect(fetchMock.mock.calls[0][1]?.body).toBe(
      fetchMock.mock.calls[1][1]?.body,
    );
  });

  it("renders ConsoleBenchmarksPage with verified historical audit and filters", async () => {
    const user = userEvent.setup();
    wrap(<ConsoleBenchmarksPage />);

    expect(screen.getByText(/910,019 rows/i)).toBeInTheDocument();
    expect(screen.getByText(/29 \/ 29 passed/i)).toBeInTheDocument();
    expect(screen.getAllByText(/1797312585546/).length).toBeGreaterThan(0);

    const vuSelect = screen.getByLabelText(/Concurrency \(VUs\)/i);
    await user.selectOptions(vuSelect, "10000");
    expect(
      screen.getByText(/Filter Measured Trials \(4 of 27 shown/i),
    ).toBeInTheDocument();
  });

  it("shows honest unavailable state on ConsoleLivePage when backend and Prometheus are down", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("ECONNREFUSED"),
    );

    wrap(<ConsoleLivePage />);

    await screen.findByText(/API \/health unreachable/i);
    expect(screen.getByText(/Metrics unavailable:/i)).toBeInTheDocument();
  });
});
