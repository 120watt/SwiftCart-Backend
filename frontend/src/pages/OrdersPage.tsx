import { useEffect, useMemo, useState } from "react";
import { pollOrder } from "../lib/orderPolling";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, XCircle } from "lucide-react";
import { api, type Order, type OrderStatus } from "../lib/apiClient";
import { formatInr, formatTimeShort, formatTimestamp } from "../lib/format";
import { useAuthSession } from "../lib/authStore";
import { ErrorBanner } from "../components/ErrorBanner";
import { OrderStatusBadge } from "../components/StatusBadges";

const TERMINAL_STATES = new Set<OrderStatus>([
  "CONFIRMED",
  "FAILED",
  "CANCELLED",
]);

interface ObservedTransition {
  status: OrderStatus;
  observedAt: string;
}

export function OrdersPage() {
  const session = useAuthSession();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [page, setPage] = useState(1);
  const selectedParam = Number(searchParams.get("selected"));
  const [selectedId, setSelectedId] = useState<number | null>(
    Number.isInteger(selectedParam) && selectedParam > 0 ? selectedParam : null,
  );
  const [observedByOrder, setObservedByOrder] = useState<
    Record<number, ObservedTransition[]>
  >({});

  const sessionId = session?.id ?? null;
  useEffect(() => {
    setObservedByOrder({});
    setSelectedId(
      Number.isInteger(selectedParam) && selectedParam > 0 ? selectedParam : null,
    );
  }, [sessionId, selectedParam]);

  useEffect(() => {
    if (Number.isInteger(selectedParam) && selectedParam > 0) {
      setSelectedId(selectedParam);
    }
  }, [selectedParam]);

  const ordersQuery = useQuery({
    queryKey: ["orders", session?.id, page],
    queryFn: ({ signal }) => pollOrder(signal, () => api.listOrders(page, 20, signal)),
    enabled: !!session,
    refetchInterval: (query) => {
      const items = query.state.data?.data.items;
      if (!items || query.state.error) return false;
      return items.some((o) => !TERMINAL_STATES.has(o.status)) ? 2000 : false;
    },
  });

  const orders = useMemo(
    () => ordersQuery.data?.data.items ?? [],
    [ordersQuery.data],
  );

  useEffect(() => {
    if (selectedId === null && orders.length > 0) {
      setSelectedId(orders[0].id);
    }
  }, [selectedId, orders]);

  const detailQuery = useQuery({
    queryKey: ["order", session?.id, selectedId],
    queryFn: ({ signal }) => pollOrder(signal, () => api.getOrder(selectedId!, { signal })),
    enabled: !!session && selectedId !== null && selectedId > 0,
    refetchInterval: (query) => {
      const status = query.state.data?.data.status;
      if (!status || query.state.error) return false;
      return TERMINAL_STATES.has(status) ? false : 1000;
    },
  });

  const selectedOrder: Order | undefined = detailQuery.data?.data;

  useEffect(() => {
    if (!selectedOrder) return;
    setObservedByOrder((prev) => {
      const list = prev[selectedOrder.id] ?? [];
      if (list.some((x) => x.status === selectedOrder.status)) return prev;
      return {
        ...prev,
        [selectedOrder.id]: [
          ...list,
          {
            status: selectedOrder.status,
            observedAt: new Date().toISOString(),
          },
        ],
      };
    });
  }, [selectedOrder]);

  const cancelMutation = useMutation({
    mutationFn: (orderId: number) => api.cancelOrder(orderId),
    onSuccess: (_data, orderId) => {
      void queryClient.invalidateQueries({ queryKey: ["order", session?.id, orderId] });
      void queryClient.invalidateQueries({ queryKey: ["orders", session?.id] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (_err, orderId) => {
      void queryClient.invalidateQueries({ queryKey: ["order", session?.id, orderId] });
      void queryClient.invalidateQueries({ queryKey: ["orders", session?.id] });
    },
  });

  const observed = selectedOrder ? observedByOrder[selectedOrder.id] ?? [] : [];

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">Orders &amp; Lifecycle Tracking</h1>
        <p className="page-subtitle">
          State transitions follow PostgreSQL rules:{" "}
          <span className="mono">PENDING → PROCESSING → CONFIRMED | FAILED</span>,
          or <span className="mono">PENDING → CANCELLED</span>. Active orders
          poll automatically until terminal or a read error. Refresh after a failed read.
        </p>
      </div>

      {!session ? (
        <div className="panel">
          Sign in to inspect your order history and cancel pending orders.{" "}
          <Link to="/account">Go to Account</Link>
        </div>
      ) : (
        <>
          {ordersQuery.error && <ErrorBanner error={ordersQuery.error} />}
          {detailQuery.error && <ErrorBanner error={detailQuery.error} />}
          {cancelMutation.error && (
            <ErrorBanner
              error={cancelMutation.error}
              onDismiss={() => cancelMutation.reset()}
            />
          )}

          <div className="grid grid-2">
            <section className="panel stack">
              <div className="panel-header">
                <h2 className="panel-title">Your Orders (newest first)</h2>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void ordersQuery.refetch()}
                  disabled={ordersQuery.isFetching}
                >
                  <RefreshCw size={13} /> Refresh
                </button>
              </div>

              {ordersQuery.isLoading ? (
                <div className="muted">Loading orders...</div>
              ) : orders.length === 0 ? (
                <div className="notice">
                  No orders on this account yet.{" "}
                  <Link to="/products">Purchase a product</Link> to observe an
                  order lifecycle.
                </div>
              ) : (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Product</th>
                          <th className="num">Qty</th>
                          <th className="num">Total</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orders.map((o) => {
                          const isSelected = o.id === selectedId;
                          return (
                            <tr
                              key={o.id}
                              style={{
                                background: isSelected
                                  ? "var(--surface-alt)"
                                  : undefined,
                                cursor: "pointer",
                              }}
                              onClick={() => {
                                setSelectedId(o.id);
                                setSearchParams({ selected: String(o.id) });
                              }}
                            >
                              <td className="mono" style={{ fontWeight: 700 }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{
                                    padding: "2px 6px",
                                    borderColor: isSelected
                                      ? "var(--primary)"
                                      : "transparent",
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedId(o.id);
                                    setSearchParams({ selected: String(o.id) });
                                  }}
                                >
                                  #{o.id}
                                </button>
                              </td>
                              <td className="mono">#{o.productId}</td>
                              <td className="num mono">{o.quantity}</td>
                              <td className="num mono">
                                {formatInr(o.quantity * o.unitPrice)}
                              </td>
                              <td>
                                <OrderStatusBadge status={o.status} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div
                    className="row"
                    style={{ justifyContent: "space-between" }}
                  >
                    <span className="mono muted" style={{ fontSize: 12 }}>
                      Page {page}
                    </span>
                    <div className="row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={orders.length < 20}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>

            <section className="panel stack">
              <div className="panel-header">
                <h2 className="panel-title">
                  {selectedOrder
                    ? `Order #${selectedOrder.id} Detail`
                    : "Order Detail"}
                </h2>
                {selectedOrder && (
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void detailQuery.refetch()}
                      disabled={detailQuery.isFetching}
                    >
                      <RefreshCw size={13} /> Poll Now
                    </button>
                    {selectedOrder.status === "PENDING" && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={cancelMutation.isPending}
                        onClick={() => cancelMutation.mutate(selectedOrder.id)}
                      >
                        <XCircle size={13} /> Cancel Order
                      </button>
                    )}
                  </div>
                )}
              </div>

              {!selectedOrder ? (
                <div className="muted">
                  Select an order from the table to inspect timestamps and state
                  progression.
                </div>
              ) : (
                <>
                  <div className="grid grid-2">
                    <div className="stat-card">
                      <div className="stat-label">Current Status</div>
                      <div style={{ marginTop: 6 }}>
                        <OrderStatusBadge status={selectedOrder.status} />
                      </div>
                      <div className="stat-meta">
                        {TERMINAL_STATES.has(selectedOrder.status)
                          ? "Terminal state — polling stopped"
                          : "Active — polling every 1.0s"}
                      </div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Amount</div>
                      <div className="stat-value">
                        {formatInr(
                          selectedOrder.quantity * selectedOrder.unitPrice,
                        )}
                      </div>
                      <div className="stat-meta mono">
                        {selectedOrder.quantity} ×{" "}
                        {formatInr(selectedOrder.unitPrice)} (product #
                        {selectedOrder.productId})
                      </div>
                    </div>
                  </div>

                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Lifecycle Checkpoint</th>
                          <th>Timestamp / Observation</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>Accepted &amp; persisted in PostgreSQL (PENDING)</td>
                          <td className="mono">
                            {formatTimestamp(selectedOrder.createdAt)}
                          </td>
                        </tr>
                        <tr>
                          <td>
                            Worker claim (PROCESSING)
                          </td>
                          <td className="mono">
                            {observed.find((x) => x.status === "PROCESSING")
                              ? `Observed ${formatTimeShort(
                                  observed.find((x) => x.status === "PROCESSING")
                                    ?.observedAt,
                                )}`
                              : selectedOrder.status === "CONFIRMED" ||
                                  selectedOrder.status === "FAILED"
                                ? "Completed between polls (not directly sampled)"
                                : selectedOrder.status === "CANCELLED"
                                  ? "Skipped (cancelled while PENDING)"
                                  : "Awaiting worker pickup"}
                          </td>
                        </tr>
                        <tr>
                          <td>
                            Terminal outcome (
                            {TERMINAL_STATES.has(selectedOrder.status)
                              ? selectedOrder.status
                              : "CONFIRMED / FAILED / CANCELLED"}
                            )
                          </td>
                          <td className="mono">
                            {selectedOrder.completedAt
                              ? formatTimestamp(selectedOrder.completedAt)
                              : "Not yet completed"}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {observed.length > 0 && (
                    <div>
                      <div
                        className="muted"
                        style={{ fontSize: 12, marginBottom: 4 }}
                      >
                        Client-observed responses for this session
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        {observed.map((entry, idx) => (
                          <span key={`${entry.status}-${idx}`} className="badge">
                            {entry.status} @ {formatTimeShort(entry.observedAt)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
