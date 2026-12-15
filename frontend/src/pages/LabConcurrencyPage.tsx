import { useEffect, useMemo, useRef, useState } from "react";
import { pollOrder, waitForPoll } from "../lib/orderPolling";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Play, Square, UserPlus, Users } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, ApiError, type OrderStatus } from "../lib/apiClient";
import {
  addLabAccount,
  getLabAccounts,
  getAuthSession,
  clearLabAccounts,
  useAuthSession,
  useLabAccounts,
} from "../lib/authStore";
import { formatInr } from "../lib/format";
import { ErrorBanner } from "../components/ErrorBanner";
import { OrderStatusBadge } from "../components/StatusBadges";

interface BurstOrderRow {
  attemptIndex: number;
  accountId: number;
  idempotencyKey: string;
  httpStatus: number;
  latencyMs: number;
  orderId?: number;
  initialStatus?: OrderStatus;
  finalStatus?: OrderStatus;
  errorCode?: string;
  requestId?: string | null;
}

interface BurstResult {
  startedAt: string;
  elapsedMs: number;
  productId: number;
  productName: string;
  unitPrice: number;
  snapshotBefore: number;
  snapshotAfter: number | null;
  accountMode: "single" | "pool";
  distinctAccounts: number;
  attempted: number;
  aborted: boolean;
  accepted: number;
  outOfStock: number;
  otherErrors: number;
  errorBreakdown: Record<string, number>;
  latencyStats: { min: number; p50: number; p95: number; max: number } | null;
  rows: BurstOrderRow[];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx] * 10) / 10;
}

const CONCURRENCY_PRESETS = [10, 25, 50, 100];

export function LabConcurrencyPage() {
  const session = useAuthSession();
  const labAccounts = useLabAccounts();
  const queryClient = useQueryClient();

  const [productId, setProductId] = useState(1);
  const [concurrency, setConcurrency] = useState(25);
  const [qtyPerRequest, setQtyPerRequest] = useState(5);
  const [accountMode, setAccountMode] = useState<"single" | "pool">("single");
  const [poolTarget, setPoolTarget] = useState(5);
  const [creatingPool, setCreatingPool] = useState(false);
  const [poolError, setPoolError] = useState<unknown>(null);

  const [running, setRunning] = useState(false);
  const [pollingFinal, setPollingFinal] = useState(false);
  const [runError, setRunError] = useState<unknown>(null);
  const [result, setResult] = useState<BurstResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const productsQuery = useQuery({
    queryKey: ["lab-products"],
    queryFn: () => api.listProducts({ page: 1, limit: 20 }),
  });

  const selectedProductQuery = useQuery({
    queryKey: ["product", productId],
    queryFn: () => api.getProduct(productId, "lab"),
    enabled: productId > 0,
  });

  const selectedProduct = selectedProductQuery.data?.data;
  const products = productsQuery.data?.data.items ?? [];

  const totalRequestedUnits = concurrency * qtyPerRequest;
  const willContendStock =
    selectedProduct !== undefined &&
    totalRequestedUnits > selectedProduct.available;

  async function handleProvisionPool() {
    setCreatingPool(true);
    setPoolError(null);
    try {
      const needed = Math.max(0, poolTarget - labAccounts.length);
      for (let i = 0; i < needed; i++) {
        const suffix = crypto.randomUUID().slice(0, 8);
        const email = `lab-${suffix}@example.test`;
        const password = `synth-${crypto.randomUUID()}`;
        const reg = await api.register(email, password, "lab");
        if (!mountedRef.current) return;
        const login = await api.login(reg.data.email, password, "lab");
        if (!mountedRef.current) return;
        addLabAccount({
          id: login.data.id,
          email: reg.data.email,
          role: login.data.role,
          token: login.data.token,
        });
      }
    } catch (err) {
      setPoolError(err);
    } finally {
      setCreatingPool(false);
    }
  }

  async function handleRunBurst() {
    if (running || !selectedProduct) return;

    const accounts = accountMode === "pool"
      ? getLabAccounts()
      : session && getAuthSession() === session ? [session] : [];

    if (accounts.length === 0) {
      setRunError(
        new Error(
          "Sign in with an account or provision synthetic lab accounts first.",
        ),
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const signal = controller.signal;
    setRunning(true);
    setRunError(null);
    setResult(null);

    try {
      const beforeSnap = await api.getProduct(selectedProduct.id, "lab");
      const freshProduct = beforeSnap.data;
      if (signal.aborted || !mountedRef.current) return;
      if (beforeSnap.remainingRequests !== undefined &&
          beforeSnap.remainingRequests < concurrency + accounts.length + 20) {
        throw new Error("Insufficient shared API quota for this burst and polling. Wait for the next rate window.");
      }
      const runTag = crypto.randomUUID();
      const started = performance.now();

      const tasks = Array.from({ length: concurrency }, async (_, idx) => {
        if (signal.aborted) return null;
        const acct = accounts[idx % accounts.length];
        const key = `lab-${runTag}-${idx}`;
        const t0 = performance.now();
        try {
          const res = await api.checkout(
            {
              productId: freshProduct.id,
              quantity: qtyPerRequest,
              expectedPrice: freshProduct.price,
            },
            key,
            { token: acct.token, source: "lab", skipInspector: true },
          );
          const row: BurstOrderRow = {
            attemptIndex: idx + 1,
            accountId: acct.id,
            idempotencyKey: key,
            httpStatus: res.status,
            latencyMs: res.durationMs,
            orderId: res.data.id,
            initialStatus: res.data.status,
            finalStatus: res.data.status,
            requestId: res.requestId,
          };
          return row;
        } catch (err) {
          const latencyMs = Math.round((performance.now() - t0) * 10) / 10;
          const apiErr = err instanceof ApiError ? err : null;
          const row: BurstOrderRow = {
            attemptIndex: idx + 1,
            accountId: acct.id,
            idempotencyKey: key,
            httpStatus: apiErr?.status ?? 0,
            latencyMs: apiErr?.durationMs ?? latencyMs,
            errorCode: apiErr?.code ?? "REQUEST_FAILED",
            requestId: apiErr?.requestId ?? null,
          };
          return row;
        }
      });

      const settled = (await Promise.all(tasks)).filter(
        (x): x is BurstOrderRow => x !== null,
      );
      const elapsedMs = Math.round((performance.now() - started) * 10) / 10;

      const acceptedRows = settled.filter((r) => r.orderId !== undefined);
      const outOfStock = settled.filter(
        (r) => r.errorCode === "OUT_OF_STOCK",
      ).length;
      const errorBreakdown: Record<string, number> = {};
      for (const r of settled) {
        if (r.errorCode) {
          errorBreakdown[r.errorCode] =
            (errorBreakdown[r.errorCode] ?? 0) + 1;
        }
      }
      const otherErrors = settled.length - acceptedRows.length - outOfStock;
      const latencies = settled.map((r) => r.latencyMs).sort((a, b) => a - b);

      const initialResult: BurstResult = {
        startedAt: new Date().toISOString(),
        elapsedMs,
        productId: freshProduct.id,
        productName: freshProduct.name,
        unitPrice: freshProduct.price,
        snapshotBefore: freshProduct.available,
        snapshotAfter: null,
        accountMode:
          accountMode === "pool" && labAccounts.length > 0 ? "pool" : "single",
        distinctAccounts: new Set(settled.map((r) => r.accountId)).size,
        attempted: settled.length,
        aborted: signal.aborted,
        accepted: acceptedRows.length,
        outOfStock,
        otherErrors,
        errorBreakdown,
        latencyStats: latencies.length
          ? {
              min: latencies[0],
              p50: percentile(latencies, 50),
              p95: percentile(latencies, 95),
              max: latencies[latencies.length - 1],
            }
          : null,
        rows: settled,
      };
      if (!mountedRef.current) return;
      setResult(initialResult);

      if (acceptedRows.length && !signal.aborted) {
        setPollingFinal(true);
        const budget = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
        const pending = new Map(acceptedRows.map((r) => [r.orderId!, r.accountId]));
        const latest = new Map<number, OrderStatus>();
        function observe(id: number, status: OrderStatus) {
          if (!pending.has(id)) return;
          latest.set(id, status);
          if (status !== "PENDING" && status !== "PROCESSING") pending.delete(id);
        }
        for (const r of acceptedRows) observe(r.orderId!, r.initialStatus!);
        try {
          while (pending.size) {
            for (const { id, token } of accounts) {
              const ids = [...pending].filter(([, owner]) => owner === id);
              if (!ids.length) continue;
              const page = await pollOrder(budget, () => api.listOrders(1, 100, budget, token));
              const seen = new Set<number>();
              for (const item of page.data.items) {
                seen.add(item.id);
                observe(item.id, item.status);
              }
              // Concurrent purchases can push a target beyond the newest 100.
              for (const [target] of ids) {
                if (seen.has(target)) continue;
                const detail = await pollOrder(budget, () =>
                  api.getOrder(target, { token, signal: budget, skipInspector: true }));
                observe(target, detail.data.status);
              }
              if (mountedRef.current && !budget.aborted) {
                setResult((prev) => prev && ({
                  ...prev,
                  rows: prev.rows.map((r) => r.orderId
                    ? { ...r, finalStatus: latest.get(r.orderId) ?? r.finalStatus } : r),
                }));
              }
            }
            if (pending.size) await waitForPoll(600, budget);
          }
        } catch (err) {
          if (!budget.aborted) throw err;
          if (mountedRef.current && !signal.aborted) {
            setRunError(new Error("Polling timed out. Results show last observed states."));
          }
        }
        if (mountedRef.current) setPollingFinal(false);
      }

      // Read post-burst product snapshot (note: Redis cache TTL is 5s if unchanged).
      if (mountedRef.current && !signal.aborted) {
        try {
          const afterSnap = await api.getProduct(freshProduct.id, "lab");
          if (mountedRef.current) {
            setResult((prev) =>
              prev ? { ...prev, snapshotAfter: afterSnap.data.available } : prev,
            );
          }
        } catch {
          // Leave null if unavailable.
        }

        void queryClient.invalidateQueries({ queryKey: ["products"] });
        void queryClient.invalidateQueries({ queryKey: ["lab-products"] });
        void queryClient.invalidateQueries({ queryKey: ["product", productId] });
        void queryClient.invalidateQueries({ queryKey: ["orders"] });
      }
    } catch (err) {
      if (mountedRef.current) {
        setRunError(err);
      }
    } finally {
      if (mountedRef.current) {
        setRunning(false);
        setPollingFinal(false);
      }
    }
  }

  const outcomeSummary = useMemo(() => {
    if (!result) return null;
    const confirmed = result.rows.filter(
      (r) => r.finalStatus === "CONFIRMED",
    ).length;
    const pendingOrProcessing = result.rows.filter(
      (r) => r.finalStatus === "PENDING" || r.finalStatus === "PROCESSING",
    ).length;
    const failed = result.rows.filter((r) => r.finalStatus === "FAILED").length;
    const cancelled = result.rows.filter(
      (r) => r.finalStatus === "CANCELLED",
    ).length;
    return { confirmed, pendingOrProcessing, failed, cancelled };
  }, [result]);

  const chartData = useMemo(() => {
    if (!result || !outcomeSummary) return [];
    return [
      { label: "Confirmed", count: outcomeSummary.confirmed },
      { label: "Pending", count: outcomeSummary.pendingOrProcessing },
      { label: "409 Stock", count: result.outOfStock },
      { label: "Failed/Cancel", count: outcomeSummary.failed + outcomeSummary.cancelled },
      { label: "Other Err", count: result.otherErrors },
    ];
  }, [result, outcomeSummary]);

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">
          Scenario A · Concurrent Checkout &amp; Overselling Prevention
        </h1>
        <p className="page-subtitle">
          Launch a bounded concurrent burst from the browser against a
          designated synthetic product. Observe Redis Lua admission, PostgreSQL
          batched/conditional stock debits, and asynchronous worker
          finalization.
        </p>
      </div>

      <div className="notice notice-warn row" style={{ alignItems: "flex-start" }}>
        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Real database mutations &amp; browser limits:</strong> Running
          this experiment creates real synthetic order rows and consumes
          inventory in PostgreSQL. Browser tests are capped at 100 concurrent
          requests (shared 600/min API limit). Stop ends observation only. Sent requests may still commit. Timings reflect browser socket
          scheduling — use <span className="mono">scripts/bench.mjs</span> with
          k6 for 1,000–10,000 VU stress tests.
        </div>
      </div>

      <div className="grid grid-2">
        <section className="panel stack">
          <h2 className="panel-title">1. Concurrency Configuration</h2>

          <div className="grid grid-2">
            <label className="field">
              <span className="field-label">Target Demo Product (Preset)</span>
              <select
                className="select"
                value={
                  products.some((p) => p.id === productId)
                    ? String(productId)
                    : "custom"
                }
                disabled={running}
                onChange={(e) => {
                  if (e.target.value !== "custom") {
                    setProductId(Number(e.target.value));
                  }
                }}
              >
                {products.length === 0 ? (
                  <option value={1}>Product #1</option>
                ) : (
                  products.map((p) => (
                    <option key={p.id} value={p.id}>
                      #{p.id} {p.name} ({p.available.toLocaleString("en-US")}{" "}
                      avail · {formatInr(p.price)})
                    </option>
                  ))
                )}
                {!products.some((p) => p.id === productId) && (
                  <option value="custom">Custom Product #{productId}</option>
                )}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Target Product ID</span>
              <input
                className="input mono"
                type="number"
                min={1}
                disabled={running}
                aria-label="Target Product ID"
                value={productId}
                onChange={(e) =>
                  setProductId(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </label>
          </div>

          {selectedProduct && (
            <div className="notice" style={{ fontSize: 12.5 }}>
              Selected: <strong>{selectedProduct.name}</strong> (#
              {selectedProduct.id}) · Snapshot available:{" "}
              <strong className="mono">
                {selectedProduct.available.toLocaleString("en-US")}
              </strong>{" "}
              units · Unit price:{" "}
              <strong className="mono">
                {formatInr(selectedProduct.price)}
              </strong>
              .
              {selectedProduct.available === 0 ? (
                <div style={{ color: "var(--err-fg)", marginTop: 4 }}>
                  This product currently has 0 available units — all attempts
                  will return <span className="mono">OUT_OF_STOCK</span>.
                  Choose another demo product (e.g. Flash 2–5) or restock as
                  admin.
                </div>
              ) : willContendStock ? (
                <div style={{ color: "var(--ok-fg)", marginTop: 4 }}>
                  Overselling contention active: requesting{" "}
                  <span className="mono">{totalRequestedUnits}</span> units
                  against <span className="mono">{selectedProduct.available}</span>{" "}
                  available units will force genuine{" "}
                  <span className="mono">OUT_OF_STOCK</span> rejections.
                </div>
              ) : (
                <div className="muted" style={{ marginTop: 4 }}>
                  Requested units ({totalRequestedUnits}) ≤ available stock (
                  {selectedProduct.available}). To observe overselling
                  prevention, pick a limited-stock product (like Flash 1) or
                  raise quantity/requests so total demand exceeds available
                  units.
                </div>
              )}
            </div>
          )}

          <div className="field">
            <span className="field-label">Concurrent HTTP Requests</span>
            <div className="row">
              {CONCURRENCY_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={running}
                  className={`btn btn-sm ${concurrency === n ? "btn-primary" : ""}`}
                  onClick={() => setConcurrency(n)}
                >
                  {n}
                </button>
              ))}
              <input
                className="input mono"
                style={{ width: 84 }}
                type="number"
                min={1}
                max={100}
                disabled={running}
                value={concurrency}
                onChange={(e) =>
                  setConcurrency(
                    Math.min(100, Math.max(1, Math.trunc(Number(e.target.value)) || 1)),
                  )
                }
              />
            </div>
          </div>

          <label className="field" style={{ maxWidth: 180 }}>
            <span className="field-label">Quantity per Request (1–10)</span>
            <input
              className="input mono"
              type="number"
              min={1}
              max={10}
              disabled={running}
              value={qtyPerRequest}
              onChange={(e) =>
                setQtyPerRequest(
                  Math.min(10, Math.max(1, Math.trunc(Number(e.target.value)) || 1)),
                )
              }
            />
          </label>
        </section>

        <section className="panel stack">
          <h2 className="panel-title">2. Account Identity Model</h2>
          <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
            Authentication routes are capped at 30 requests/min. Never register
            hundreds of accounts during a burst. Choose whether to test
            single-account concurrency (distinct keys) or reuse a small
            pre-authenticated synthetic pool.
          </p>

          <div className="stack" style={{ gap: 8 }}>
            <label className="row" style={{ cursor: "pointer" }}>
              <input
                type="radio"
                name="acctMode"
                disabled={running}
                checked={accountMode === "single"}
                onChange={() => setAccountMode("single")}
              />
              <span>
                <strong>Single-account burst</strong> (active session{" "}
                <span className="mono">
                  {session ? `#${session.id} (${session.email})` : "not signed in"}
                </span>{" "}
                with {concurrency} unique <span className="mono">Idempotency-Key</span>
                s)
              </span>
            </label>

            <label className="row" style={{ cursor: "pointer" }}>
              <input
                type="radio"
                name="acctMode"
                disabled={running}
                checked={accountMode === "pool"}
                onChange={() => setAccountMode("pool")}
              />
              <span>
                <strong>Pre-authenticated synthetic pool</strong> (
                <span className="mono">{labAccounts.length}</span> ready
                customer account(s) in memory)
              </span>
            </label>
          </div>

          <div
            className="panel"
            style={{ background: "var(--surface-alt)", padding: 12 }}
          >
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div className="row" style={{ gap: 6 }}>
                <Users size={15} />
                <strong style={{ fontSize: 13 }}>
                  Synthetic Account Pool ({labAccounts.length}/10)
                </strong>
              </div>
              {labAccounts.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={clearLabAccounts}
                  disabled={creatingPool || running}
                >
                  Clear Pool
                </button>
              )}
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <label className="row" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  Target size:
                </span>
                <input
                  className="input mono"
                  style={{ width: 64 }}
                  type="number"
                  min={2}
                  max={10}
                  value={poolTarget}
                  disabled={creatingPool}
                  onChange={(e) =>
                    setPoolTarget(
                      Math.min(10, Math.max(2, Math.trunc(Number(e.target.value)) || 2)),
                    )
                  }
                />
              </label>
              <button
                type="button"
                className="btn btn-sm"
                disabled={running || creatingPool || labAccounts.length >= poolTarget}
                onClick={handleProvisionPool}
              >
                <UserPlus size={13} />{" "}
                {creatingPool
                  ? "Creating sequentially..."
                  : `Provision up to ${poolTarget} accounts`}
              </button>
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
              Each new account uses 2 auth requests (register + login) out of
              the 30/min auth budget.
            </div>
            {poolError !== null && (
              <div style={{ marginTop: 8 }}>
                <ErrorBanner
                  error={poolError}
                  onDismiss={() => setPoolError(null)}
                />
              </div>
            )}
          </div>

          <div className="row" style={{ justifyContent: "space-between", marginTop: "auto" }}>
            {!session && accountMode === "single" ? (
              <Link to="/account" className="btn btn-sm">
                Sign In First
              </Link>
            ) : (
              <span className="mono muted" style={{ fontSize: 12 }}>
                Total demand: {totalRequestedUnits} unit(s) across{" "}
                {accountMode === "pool" && labAccounts.length > 0
                  ? `${Math.min(concurrency, labAccounts.length)} account(s)`
                  : "1 account"}
              </span>
            )}
            <div className="row">
              {running && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    abortRef.current?.abort();
                  }}
                >
                  <Square size={14} /> Stop
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  running || creatingPool ||
                  !selectedProduct ||
                  (accountMode === "single" && !session) ||
                  (accountMode === "pool" && labAccounts.length === 0)
                }
                onClick={handleRunBurst}
              >
                <Play size={14} />{" "}
                {running
                  ? "Running Concurrent Burst..."
                  : `Run ${concurrency} Concurrent Checkouts`}
              </button>
            </div>
          </div>
        </section>
      </div>

      {runError !== null && (
        <ErrorBanner error={runError} onDismiss={() => setRunError(null)} />
      )}

      {result && outcomeSummary && (
        <section className="panel stack">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                Burst Results — {result.productName} (#{result.productId})
              </h2>
              <div className="mono muted" style={{ fontSize: 12 }}>
                {result.accountMode === "pool"
                  ? `Multi-account pool (${result.distinctAccounts} distinct synthetic account(s))`
                  : `Single-account concurrency (1 account, ${result.attempted} distinct keys)`}{" "}
                · Elapsed: {result.elapsedMs} ms
                {pollingFinal ? " · Polling active orders..." : ""}
              </div>
            </div>
            <span
              className={
                result.otherErrors === 0 ? "badge badge-ok" : "badge badge-warn"
              }
            >
              {result.accepted} accepted / {result.attempted} attempted
            </span>
          </div>

          <div className="grid grid-4">
            <div className="stat-card">
              <div className="stat-label">Accepted (HTTP 202)</div>
              <div className="stat-value">{result.accepted}</div>
              <div className="stat-meta">
                Unique order IDs:{" "}
                {
                  new Set(
                    result.rows
                      .map((r) => r.orderId)
                      .filter((x): x is number => x !== undefined),
                  ).size
                }
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Confirmed Orders</div>
              <div className="stat-value">{outcomeSummary.confirmed}</div>
              <div className="stat-meta">
                Pending/Proc: {outcomeSummary.pendingOrProcessing} ·
                Failed/Cancel:{" "}
                {outcomeSummary.failed + outcomeSummary.cancelled}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">OUT_OF_STOCK (409)</div>
              <div className="stat-value">{result.outOfStock}</div>
              <div className="stat-meta">
                Unexpected errors: {result.otherErrors}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Observed Snapshot Stock</div>
              <div className="stat-value">
                {result.snapshotBefore} →{" "}
                {result.snapshotAfter === null ? "…" : result.snapshotAfter}
              </div>
              <div className="stat-meta">
                API snapshot only (not SQL audit)
              </div>
            </div>
          </div>

          <div className="grid grid-2">
            <div className="panel" style={{ boxShadow: "none" }}>
              <h3 className="panel-title" style={{ marginBottom: 8 }}>
                Outcome Distribution
              </h3>
              <div style={{ width: "100%", height: 210 }}>
                <ResponsiveContainer>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#DCDDD5" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#24382E" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="panel stack" style={{ boxShadow: "none" }}>
              <h3 className="panel-title">Client Request Latency &amp; Rejections</h3>
              {result.latencyStats && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Min</th>
                        <th>p50</th>
                        <th>p95</th>
                        <th>Max</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="mono">
                        <td>{result.latencyStats.min} ms</td>
                        <td>{result.latencyStats.p50} ms</td>
                        <td>{result.latencyStats.p95} ms</td>
                        <td>{result.latencyStats.max} ms</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
              {Object.keys(result.errorBreakdown).length > 0 && (
                <div>
                  <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                    Rejection / error breakdown
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {Object.entries(result.errorBreakdown).map(([code, n]) => (
                      <span key={code} className="badge badge-warn">
                        {code}: {n}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="muted" style={{ fontSize: 12 }}>
                Note: Product API reads may reflect a 5-second Redis cache if
                updated concurrently. Authoritative balance verification uses SQL
                (<span className="mono">npm run reconcile</span>).
              </div>
            </div>
          </div>

          <div className="table-wrap" style={{ maxHeight: 320, overflowY: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Account</th>
                  <th>HTTP</th>
                  <th className="num">Client RTT</th>
                  <th>Order ID</th>
                  <th>Final / Error</th>
                  <th>Idempotency-Key</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.idempotencyKey}>
                    <td className="mono">{r.attemptIndex}</td>
                    <td className="mono">#{r.accountId}</td>
                    <td className="mono">{r.httpStatus || "ERR"}</td>
                    <td className="num mono">{r.latencyMs} ms</td>
                    <td className="mono">
                      {r.orderId ? `#${r.orderId}` : "—"}
                    </td>
                    <td>
                      {r.finalStatus ? (
                        <OrderStatusBadge status={r.finalStatus} />
                      ) : (
                        <span className="badge badge-warn">
                          {r.errorCode ?? "ERROR"}
                        </span>
                      )}
                    </td>
                    <td className="mono muted" style={{ fontSize: 11.5 }}>
                      {r.idempotencyKey}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
