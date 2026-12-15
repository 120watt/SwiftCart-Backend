import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OrdersPage } from "../../src/pages/OrdersPage";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../src/lib/apiClient";
import { CheckoutDialog } from "../../src/components/CheckoutDialog";
import { addLabAccount, clearAuthSession, getAuthSession, setAuthSession,
  useAuthSession, useLabAccounts } from "../../src/lib/authStore";
import { useInspectedRequests } from "../../src/lib/inspectorStore";
import { observeQuota, pollOrder } from "../../src/lib/orderPolling";
import { fetchSystemHealth } from "../../src/lib/observabilityClient";

const buyer = { id: 51, email: "test@example.test", role: "customer" as const, token: "test" };
const product = { id: 7, name: "Review", category: "test", available: 3, price: 10000 };
const accepted = () => Response.json({ id: 71, status: "PENDING", replayed: true }, { status: 202 });

afterEach(() => {
  act(() => clearAuthSession());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function dialog(price = product.price, onAccepted = vi.fn()) {
  return render(<MemoryRouter>
    <CheckoutDialog product={{ ...product, price }} initialQuantity={2}
      onAccepted={onAccepted} onClose={() => {}} />
  </MemoryRouter>);
}

it("retains a truncated checkout across navigation and re-login only for its owner", async () => {
  setAuthSession(buyer);
  const broken = accepted();
  vi.spyOn(broken, "text").mockRejectedValue(new TypeError("truncated"));
  const send = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(broken)
    .mockResolvedValueOnce(accepted());
  const view = dialog();
  fireEvent.click(screen.getByRole("button", { name: /Confirm Purchase/ }));
  await screen.findByText(/Outcome unknown/);
  view.unmount();
  clearAuthSession();
  setAuthSession({ ...buyer, id: 52 });
  const other = dialog();
  expect(screen.queryByText(/Outcome unknown/)).toBeNull();
  other.unmount();
  setAuthSession(buyer);
  dialog(12500);
  fireEvent.click(screen.getByRole("button", { name: /Retry Same Key/ }));
  await screen.findByText(/Track Order #71/);
  const [original, retry] = send.mock.calls.map(([, init]) => init!);
  expect(retry.body).toEqual(original.body);
  expect(new Headers(retry.headers).get("Idempotency-Key"))
    .toEqual(new Headers(original.headers).get("Idempotency-Key"));
});

it("blocks fractional and repeated submits and ignores a late acceptance after switching", async () => {
  setAuthSession({ ...buyer, id: 53 });
  let finish!: (res: Response) => void;
  const send = vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(r => { finish = r; }));
  const onAccepted = vi.fn();
  dialog(10000, onAccepted);
  const qty = screen.getByRole("spinbutton");
  fireEvent.change(qty, { target: { value: "1.5" } });
  expect(screen.getByRole("button", { name: /Confirm Purchase/ })).toBeDisabled();
  fireEvent.change(qty, { target: { value: "1" } });
  const submit = screen.getByRole("button", { name: /Confirm Purchase/ });
  fireEvent.click(submit);
  fireEvent.click(submit);
  act(() => setAuthSession({ ...buyer, id: 54 }));
  await act(async () => { finish(accepted()); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(onAccepted).not.toHaveBeenCalled();
  expect(screen.queryByText(/Track Order/)).toBeNull();
});

it("keeps a newer account signed in when a previous request returns 401", async () => {
  setAuthSession(buyer);
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "UNAUTHORIZED" }, { status: 401 }));
  const inspector = renderHook(useInspectedRequests);
  const pending = api.getCart();
  act(() => setAuthSession({ ...buyer, id: 55 }));
  await expect(pending).rejects.toMatchObject({ status: 401 });
  expect(getAuthSession()?.id).toBe(55);
  expect(inspector.result.current).toHaveLength(0);
});

it("expires idle lab tokens and the active session without another API request", () => {
  vi.useFakeTimers();
  const token = (seconds: number) => "test." + btoa(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + seconds,
  })) + ".test";
  setAuthSession({ ...buyer, token: token(6) });
  addLabAccount({ ...buyer, token: token(2) });
  const hooks = renderHook(() => ({ user: useAuthSession(), pool: useLabAccounts() }));
  act(() => vi.advanceTimersByTime(2000));
  expect(hooks.result.current.pool).toHaveLength(0);
  expect(hooks.result.current.user).toBeTruthy();
  act(() => vi.advanceTimersByTime(4000));
  expect(hooks.result.current.user).toBeNull();
});

it("distinguishes HTTP reachability from worker health without Prometheus", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const listening = { status: "healthy", latencyMs: 2, httpStatus: 404 };
    if (url === "/probe/services") return Response.json({ services: {
      worker: listening, publisher: { status: "unavailable" }, grafana: listening, rabbit: listening,
    } });
    throw new Error("offline");
  });
  const health = await fetchSystemHealth();
  expect(health.workerProcess.state).toBe("reachable");
  expect(health.publisherProcess.state).toBe("unavailable");
  expect(health.apiReady.state).toBe("unknown");
});

it("shows a failed payment as terminal and stops reading it", async () => {
  setAuthSession(buyer);
  const order = { id: 71, productId: 7, quantity: 1, unitPrice: 10000, status: "FAILED",
    createdAt: new Date().toISOString(), completedAt: new Date().toISOString() };
  const send = vi.spyOn(globalThis, "fetch").mockImplementation(async url =>
    Response.json(String(url).includes("?") ? { items: [order], page: 1, limit: 20 } : order));
  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><OrdersPage /></MemoryRouter>
  </QueryClientProvider>);
  await screen.findByText(/Terminal state.*polling stopped/i, {}, { timeout: 3000 });
  expect(screen.getAllByText("FAILED").length).toBeGreaterThan(0);
  await new Promise(r => setTimeout(r, 1100));
  expect(send).toHaveBeenCalledTimes(2);
});

it("serializes ten buyers, respects a 429 and low quota, and cancels queued reads", async () => {
  vi.useFakeTimers();
  const ctl = new AbortController();
  const read = vi.fn(async () => Date.now());
  const reads = Array.from({ length: 10 }, () => pollOrder(ctl.signal, read));
  await vi.advanceTimersByTimeAsync(3500);
  const times = await Promise.all(reads);
  expect(times[9] - times[0]).toBeGreaterThanOrEqual(3150);
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "RATE_LIMITED" },
    { status: 429, headers: { "Retry-After": "4" } }));
  await expect(api.getOrder(1)).rejects.toMatchObject({ retryAfterSeconds: 4 });
  const next = pollOrder(ctl.signal, read);
  await vi.advanceTimersByTimeAsync(3999);
  expect(read).toHaveBeenCalledTimes(10);
  await vi.advanceTimersByTimeAsync(1);
  await next;
  observeQuota(new Headers({ RateLimit: "limit=600, remaining=18, reset=10" }));
  const stopped = pollOrder(ctl.signal, read);
  await vi.advanceTimersByTimeAsync(2000);
  ctl.abort();
  await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
  expect(read).toHaveBeenCalledTimes(11);
  await vi.advanceTimersByTimeAsync(10000);
});

it("accepts empty 204 and hides non-JSON proxy output in the inspector", async () => {
  const inspector = renderHook(useInspectedRequests);
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response("private proxy message", { status: 502 }));
  await act(async () => {
    expect((await api.cancelOrder(71)).data).toBeNull();
    await expect(api.getCart()).rejects.toMatchObject({ code: "HTTP_502" });
  });
  await waitFor(() => expect(inspector.result.current).toHaveLength(2));
  expect(JSON.stringify(inspector.result.current)).not.toContain("private proxy message");
});
