import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Search, ShoppingBag, ShoppingCart } from "lucide-react";
import { api, type Product } from "../lib/apiClient";
import { formatInr } from "../lib/format";
import { useAuthSession } from "../lib/authStore";
import { CheckoutDialog } from "../components/CheckoutDialog";
import { ErrorBanner } from "../components/ErrorBanner";
import { ProductCategoryIcon } from "../components/ProductIcon";
import { StockBadge } from "../components/StatusBadges";

const CATEGORIES = ["books", "electronics", "home", "apparel", "sports"];

export function ProductsPage() {
  const session = useAuthSession();
  const queryClient = useQueryClient();

  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [checkoutTarget, setCheckoutTarget] = useState<{
    product: Product;
    quantity: number;
  } | null>(null);
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ["products", { page, limit, category, q }],
    queryFn: () =>
      api.listProducts({
        page,
        limit,
        category: category || undefined,
        q: q || undefined,
      }),
    placeholderData: (prev) => prev,
  });

  const addToCartMutation = useMutation({
    mutationFn: ({
      productId,
      quantity,
    }: {
      productId: number;
      quantity: number;
    }) => api.addCartItem(productId, quantity),
    onSuccess: (res, vars) => {
      setCartNotice(
        `Added ${vars.quantity} unit(s) of product #${vars.productId} (cart line quantity is now ${res.data.quantity}). Cart lines do not reserve stock.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["cart"] });
    },
  });

  const items = productsQuery.data?.data.items ?? [];
  const hasNext = items.length === limit;

  const getQty = (id: number) => quantities[id] ?? 1;
  const setQty = (id: number, val: number) => {
    const clamped = Math.min(100, Math.max(1, Math.floor(val) || 1));
    setQuantities((prev) => ({ ...prev, [id]: clamped }));
  };

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setQ(searchInput.trim());
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">Product Catalogue</h1>
        <p className="page-subtitle">
          Prices are stored as integer paise and rendered in INR. Displayed
          availability is an indicative snapshot — checkout validates stock and
          price atomically in PostgreSQL.
        </p>
      </div>

      <section className="panel">
        <form
          onSubmit={handleSearchSubmit}
          className="row"
          style={{ justifyContent: "space-between", gap: 10 }}
        >
          <div className="row" style={{ flex: 1, minWidth: 260 }}>
            <label className="field" style={{ flex: 1, minWidth: 180 }}>
              <span className="field-label">Search by name</span>
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  type="search"
                  placeholder="e.g. Flash or Product 6"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
                <button type="submit" className="btn btn-primary">
                  <Search size={14} /> Search
                </button>
              </div>
            </label>

            <label className="field" style={{ minWidth: 150 }}>
              <span className="field-label">Category</span>
              <select
                className="select"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="field" style={{ width: 96 }}>
              <span className="field-label">Per page</span>
              <select
                className="select mono"
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
              >
                <option value={12}>12</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </label>
          </div>

          <div className="row" style={{ alignSelf: "flex-end" }}>
            {(q || category) && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSearchInput("");
                  setQ("");
                  setCategory("");
                  setPage(1);
                }}
              >
                Clear filters
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => void productsQuery.refetch()}
              disabled={productsQuery.isFetching}
            >
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        </form>
      </section>

      {productsQuery.error && <ErrorBanner error={productsQuery.error} />}
      {addToCartMutation.error && (
        <ErrorBanner
          error={addToCartMutation.error}
          onDismiss={() => addToCartMutation.reset()}
        />
      )}
      {cartNotice && (
        <div className="notice notice-ok row" style={{ justifyContent: "space-between" }}>
          <span>
            {cartNotice} <Link to="/cart">View cart</Link>
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setCartNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {productsQuery.isLoading ? (
        <div className="panel muted">Loading products from API...</div>
      ) : items.length === 0 ? (
        <div className="panel">
          No products matched the current filter.
        </div>
      ) : (
        <div className="grid grid-3">
          {items.map((p) => {
            const qty = getQty(p.id);
            return (
              <article key={p.id} className="panel stack" style={{ gap: 10 }}>
                <div
                  className="row"
                  style={{ justifyContent: "space-between", alignItems: "flex-start" }}
                >
                  <div className="row" style={{ gap: 8 }}>
                    <span
                      className="badge"
                      style={{ padding: "5px 6px" }}
                      title={p.category}
                    >
                      <ProductCategoryIcon category={p.category} size={16} />
                    </span>
                    <div>
                      <Link
                        to={`/products/${p.id}`}
                        style={{
                          fontWeight: 700,
                          fontSize: 15,
                          textDecoration: "none",
                        }}
                      >
                        {p.name}
                      </Link>
                      <div className="mono muted" style={{ fontSize: 11.5 }}>
                        #{p.id} · {p.category}
                      </div>
                    </div>
                  </div>
                  <StockBadge available={p.available} />
                </div>

                <div
                  className="row"
                  style={{
                    justifyContent: "space-between",
                    borderTop: "1px solid var(--border)",
                    borderBottom: "1px solid var(--border)",
                    padding: "8px 0",
                  }}
                >
                  <div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      Unit price
                    </div>
                    <div
                      className="mono"
                      style={{ fontSize: 17, fontWeight: 700, color: "var(--primary)" }}
                    >
                      {formatInr(p.price)}
                    </div>
                  </div>

                  <label className="field" style={{ width: 90 }}>
                    <span className="field-label" style={{ fontSize: 11 }}>
                      Quantity
                    </span>
                    <input
                      className="input mono"
                      type="number"
                      min={1}
                      max={100}
                      aria-label={`Quantity for ${p.name}`}
                      value={qty}
                      onChange={(e) => setQty(p.id, Number(e.target.value))}
                    />
                  </label>
                </div>

                <div className="row" style={{ justifyContent: "space-between" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!session || addToCartMutation.isPending}
                    title={
                      session
                        ? "Increment quantity in server cart"
                        : "Sign in to use cart"
                    }
                    onClick={() => {
                      setCartNotice(null);
                      addToCartMutation.mutate({
                        productId: p.id,
                        quantity: qty,
                      });
                    }}
                  >
                    <ShoppingCart size={14} /> Add to Cart
                  </button>
                  <div className="row" style={{ gap: 6 }}>
                    <Link to={`/products/${p.id}`} className="btn btn-sm">
                      Details
                    </Link>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        setCheckoutTarget({ product: p, quantity: qty })
                      }
                    >
                      <ShoppingBag size={14} /> Buy Now
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div
        className="panel row"
        style={{ justifyContent: "space-between", padding: "10px 14px" }}
      >
        <div className="mono muted" style={{ fontSize: 12.5 }}>
          Page {page} · showing {items.length} item(s)
          {productsQuery.data?.requestId
            ? ` · X-Request-Id: ${productsQuery.data.requestId}`
            : ""}
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-sm"
            disabled={page <= 1 || productsQuery.isFetching}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!hasNext || productsQuery.isFetching}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      </div>

      {checkoutTarget && (
        <CheckoutDialog
          product={checkoutTarget.product}
          initialQuantity={checkoutTarget.quantity}
          onClose={() => setCheckoutTarget(null)}
          onAccepted={() => {
            void queryClient.invalidateQueries({ queryKey: ["products"] });
            void queryClient.invalidateQueries({ queryKey: ["orders"] });
          }}
        />
      )}
    </div>
  );
}
