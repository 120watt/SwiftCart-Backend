import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { api, type CartLine, type Product } from "../lib/apiClient";
import { formatInr } from "../lib/format";
import { useAuthSession } from "../lib/authStore";
import { CheckoutDialog } from "../components/CheckoutDialog";
import { ErrorBanner } from "../components/ErrorBanner";

export function CartPage() {
  const session = useAuthSession();
  const queryClient = useQueryClient();
  const [checkoutTarget, setCheckoutTarget] = useState<{
    product: Product;
    quantity: number;
  } | null>(null);
  const [lookupError, setLookupError] = useState<unknown>(null);

  const cartQuery = useQuery({
    queryKey: ["cart", session?.id],
    queryFn: () => api.getCart(),
    enabled: !!session,
  });

  const updateMutation = useMutation({
    mutationFn: ({ productId, quantity }: { productId: number; quantity: number }) =>
      api.updateCartItem(productId, quantity),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cart"] });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (productId: number) => api.removeCartItem(productId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cart"] });
    },
  });

  async function openLineCheckout(line: CartLine) {
    setLookupError(null);
    try {
      const fresh = await api.getProduct(line.productId, "storefront");
      setCheckoutTarget({
        product: fresh.data,
        quantity: line.quantity,
      });
    } catch (err) {
      setLookupError(err);
    }
  }

  const cart = cartQuery.data?.data;

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">Shopping Cart</h1>
        <p className="page-subtitle">
          Server-persisted cart lines with live unit prices and subtotals in
          paise.
        </p>
      </div>

      <div className="notice notice-warn">
        <strong>Architecture note:</strong> Cart lines do <em>not</em> reserve
        inventory. SwiftCart supports single-product checkout (
        <span className="mono">POST /api/v1/checkout</span>) rather than an
        atomic multi-product cart transaction. Checking out an item leaves the
        cart unchanged.
      </div>

      {!session ? (
        <div className="panel">
          Sign in to inspect and manage your server-side cart.{" "}
          <Link to="/account">Go to Account</Link>
        </div>
      ) : (
        <>
          {cartQuery.error && <ErrorBanner error={cartQuery.error} />}
          {updateMutation.error && (
            <ErrorBanner
              error={updateMutation.error}
              onDismiss={() => updateMutation.reset()}
            />
          )}
          {removeMutation.error && (
            <ErrorBanner
              error={removeMutation.error}
              onDismiss={() => removeMutation.reset()}
            />
          )}
          {lookupError !== null && (
            <ErrorBanner
              error={lookupError}
              onDismiss={() => setLookupError(null)}
            />
          )}

          {cartQuery.isLoading ? (
            <div className="panel muted">Loading cart...</div>
          ) : !cart || cart.items.length === 0 ? (
            <div className="panel">
              Your cart is empty.{" "}
              <Link to="/products">Browse products</Link> to add items.
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Unit Price</th>
                      <th>Quantity (1–100)</th>
                      <th className="num">Line Subtotal</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.items.map((line) => (
                      <tr key={line.productId}>
                        <td>
                          <Link
                            to={`/products/${line.productId}`}
                            style={{ fontWeight: 600 }}
                          >
                            {line.name}
                          </Link>
                          <div className="mono muted" style={{ fontSize: 11.5 }}>
                            #{line.productId}
                          </div>
                        </td>
                        <td className="num mono">{formatInr(line.price)}</td>
                        <td>
                          <div className="row" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Decrease quantity for ${line.name}`}
                              disabled={
                                line.quantity <= 1 || updateMutation.isPending
                              }
                              onClick={() =>
                                updateMutation.mutate({
                                  productId: line.productId,
                                  quantity: line.quantity - 1,
                                })
                              }
                            >
                              <Minus size={12} />
                            </button>
                            <span
                              className="mono"
                              style={{ minWidth: 28, textAlign: "center" }}
                            >
                              {line.quantity}
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Increase quantity for ${line.name}`}
                              disabled={
                                line.quantity >= 100 || updateMutation.isPending
                              }
                              onClick={() =>
                                updateMutation.mutate({
                                  productId: line.productId,
                                  quantity: line.quantity + 1,
                                })
                              }
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        </td>
                        <td className="num mono" style={{ fontWeight: 600 }}>
                          {formatInr(line.subtotal)}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => void openLineCheckout(line)}
                            >
                              <ShoppingBag size={13} /> Checkout Item
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={removeMutation.isPending}
                              onClick={() =>
                                removeMutation.mutate(line.productId)
                              }
                            >
                              <Trash2 size={13} /> Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div
                className="panel row"
                style={{ justifyContent: "space-between" }}
              >
                <div className="muted">
                  Server-computed cart total across {cart.items.length} line(s)
                </div>
                <div
                  className="mono"
                  style={{ fontSize: 18, fontWeight: 700, color: "var(--primary)" }}
                >
                  {formatInr(cart.total)}
                </div>
              </div>
            </>
          )}
        </>
      )}

      {checkoutTarget && (
        <CheckoutDialog
          product={checkoutTarget.product}
          initialQuantity={checkoutTarget.quantity}
          onClose={() => setCheckoutTarget(null)}
          onAccepted={() => {
            void queryClient.invalidateQueries({ queryKey: ["orders"] });
            void queryClient.invalidateQueries({ queryKey: ["products"] });
          }}
        />
      )}
    </div>
  );
}
