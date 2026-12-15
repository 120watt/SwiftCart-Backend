import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RefreshCw, ShieldAlert, ShoppingBag, ShoppingCart } from "lucide-react";
import { api } from "../lib/apiClient";
import { formatInr } from "../lib/format";
import { useAuthSession } from "../lib/authStore";
import { CheckoutDialog } from "../components/CheckoutDialog";
import { ErrorBanner } from "../components/ErrorBanner";
import { ProductCategoryIcon } from "../components/ProductIcon";
import { StockBadge } from "../components/StatusBadges";

export function ProductDetailPage() {
  const { id } = useParams();
  const productId = Number(id);
  const session = useAuthSession();
  const queryClient = useQueryClient();

  const [quantity, setQuantity] = useState(1);
  const [restockQty, setRestockQty] = useState(10);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const productQuery = useQuery({
    queryKey: ["product", productId],
    queryFn: () => api.getProduct(productId),
    enabled: Number.isInteger(productId) && productId > 0,
  });

  const addToCart = useMutation({
    mutationFn: () => api.addCartItem(productId, quantity),
    onSuccess: (res) => {
      setFeedback(
        `Added ${quantity} unit(s) to cart (cart line now ${res.data.quantity}).`,
      );
      void queryClient.invalidateQueries({ queryKey: ["cart"] });
    },
  });

  const restock = useMutation({
    mutationFn: () => api.restockProduct(productId, restockQty),
    onSuccess: () => {
      setFeedback(
        `Restocked +${restockQty} unit(s) in PostgreSQL. Refresh to verify the stock snapshot.`,
      );
      void productQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
  });

  const product = productQuery.data?.data;

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <Link to="/products" className="btn btn-sm">
          <ArrowLeft size={14} /> Back to Catalogue
        </Link>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void productQuery.refetch()}
          disabled={productQuery.isFetching}
        >
          <RefreshCw size={14} /> Refresh Snapshot
        </button>
      </div>

      {productQuery.error && <ErrorBanner error={productQuery.error} />}
      {addToCart.error && (
        <ErrorBanner
          error={addToCart.error}
          onDismiss={() => addToCart.reset()}
        />
      )}
      {restock.error && (
        <ErrorBanner
          error={restock.error}
          onDismiss={() => restock.reset()}
        />
      )}
      {feedback && (
        <div className="notice notice-ok row" style={{ justifyContent: "space-between" }}>
          <span>{feedback}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setFeedback(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {productQuery.isLoading ? (
        <div className="panel muted">Loading product #{id}...</div>
      ) : product ? (
        <>
          <section className="panel stack">
            <div
              className="row"
              style={{ justifyContent: "space-between", alignItems: "flex-start" }}
            >
              <div className="row" style={{ gap: 10 }}>
                <span className="badge" style={{ padding: 8 }}>
                  <ProductCategoryIcon category={product.category} size={20} />
                </span>
                <div>
                  <h1 className="page-title">{product.name}</h1>
                  <div className="mono muted" style={{ fontSize: 12 }}>
                    Product #{product.id} · Category: {product.category}
                  </div>
                </div>
              </div>
              <StockBadge available={product.available} />
            </div>

            <div className="grid grid-3">
              <div className="stat-card">
                <div className="stat-label">Unit Price</div>
                <div className="stat-value">{formatInr(product.price)}</div>
                <div className="stat-meta mono">{product.price} paise</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Snapshot Availability</div>
                <div className="stat-value">
                  {product.available.toLocaleString("en-US")}
                </div>
                <div className="stat-meta">
                  Indicative (Redis product cache TTL 5s)
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Read Latency</div>
                <div className="stat-value">
                  {productQuery.data?.durationMs ?? "—"} ms
                </div>
                <div className="stat-meta mono">
                  {productQuery.data?.requestId ?? "—"}
                </div>
              </div>
            </div>

            <div className="notice">
              Product detail responses may lag inventory mutations by up to 5
              seconds when <span className="mono">CACHE=true</span>. Checkout
              always verifies price and available stock inside PostgreSQL.
            </div>

            <div className="row" style={{ justifyContent: "space-between" }}>
              <label className="field" style={{ width: 120 }}>
                <span className="field-label">Quantity (1–100)</span>
                <input
                  className="input mono"
                  type="number"
                  min={1}
                  max={100}
                  value={quantity}
                  onChange={(e) =>
                    setQuantity(
                      Math.min(100, Math.max(1, Number(e.target.value) || 1)),
                    )
                  }
                />
              </label>

              <div className="row" style={{ alignSelf: "flex-end" }}>
                <button
                  type="button"
                  className="btn"
                  disabled={!session || addToCart.isPending || !Number.isInteger(quantity)}
                  onClick={() => {
                    setFeedback(null);
                    addToCart.mutate();
                  }}
                >
                  <ShoppingCart size={14} /> Add to Cart
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setCheckoutOpen(true)}
                >
                  <ShoppingBag size={14} /> Buy Now (
                  {formatInr(product.price * quantity)})
                </button>
              </div>
            </div>
          </section>

          {session?.role === "admin" && (
            <section className="panel stack">
              <div className="row" style={{ gap: 8 }}>
                <ShieldAlert size={16} color="var(--accent)" />
                <h2 className="panel-title">
                  Administrator Inventory Restock
                </h2>
              </div>
              <div className="notice notice-warn">
                <strong>Additive semantics:</strong>{" "}
                <span className="mono">
                  POST /api/v1/admin/products/{product.id}/restock
                </span>{" "}
                adds units to both <span className="mono">total</span> and{" "}
                <span className="mono">available</span>. Do not blindly retry an
                ambiguous failure without checking current stock first.
              </div>
              <div className="row">
                <label className="field" style={{ width: 180 }}>
                  <span className="field-label">Units to add (1–1,000,000)</span>
                  <input
                    className="input mono"
                    type="number"
                    min={1}
                    max={1000000}
                    value={restockQty}
                    onChange={(e) =>
                      setRestockQty(
                        Math.min(
                          1000000,
                          Math.max(1, Number(e.target.value) || 1),
                        ),
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-accent"
                  style={{ alignSelf: "flex-end" }}
                  disabled={restock.isPending || !Number.isInteger(restockQty)}
                  onClick={() => {
                    setFeedback(null);
                    restock.mutate();
                  }}
                >
                  {restock.isPending
                    ? "Restocking..."
                    : `Add +${restockQty} Units`}
                </button>
              </div>
            </section>
          )}

          {checkoutOpen && (
            <CheckoutDialog
              product={product}
              initialQuantity={quantity}
              onClose={() => setCheckoutOpen(false)}
              onAccepted={() => {
                void productQuery.refetch();
                void queryClient.invalidateQueries({ queryKey: ["orders"] });
              }}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
