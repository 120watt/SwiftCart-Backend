const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatInr(paise: number): string {
  return inrFormatter.format(paise / 100);
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    hour12: false,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString(undefined, {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function generateIdempotencyKey(prefix = "web"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const ERROR_EXPLANATIONS: Record<string, string> = {
  INVALID_REQUEST:
    "Request parameters or JSON payload failed schema validation at the API boundary.",
  INVALID_QUANTITY:
    "Quantity must be an integer between 1 and 100 (or up to 1,000,000 for admin restock).",
  INVALID_BODY: "Request body exceeded the 16 KiB limit or used unsupported encoding.",
  INVALID_LOGIN: "Email or password did not match any account.",
  UNAUTHORIZED:
    "Authentication token is missing, malformed, or expired (1-hour lifetime). Sign in again.",
  FORBIDDEN: "This action requires an administrator account verified in PostgreSQL.",
  EMAIL_TAKEN: "An account with that email address already exists.",
  RATE_LIMITED:
    "API or authentication rate limit exceeded. Wait for the Retry-After window before retrying.",
  PRODUCT_NOT_FOUND: "The requested product ID does not exist.",
  ITEM_NOT_FOUND: "That product is not currently in your cart.",
  ORDER_NOT_FOUND: "Order not found or does not belong to the signed-in account.",
  CART_LIMIT: "Adding this quantity would exceed the 100-unit per-product cart limit.",
  CART_TOTAL_TOO_LARGE: "Cart total exceeded safe integer bounds.",
  OUT_OF_STOCK:
    "Insufficient inventory available (rejected by Redis admission or PostgreSQL stock check).",
  PRICE_CHANGED:
    "The expected unit price does not match the current catalogue price. Refresh product details and confirm the current price.",
  IDEMPOTENCY_CONFLICT:
    "This Idempotency-Key is already bound to a different product, quantity, or price on your account.",
  ORDER_NOT_PENDING:
    "Cancellation was rejected because the worker already claimed or finalized this order.",
  CHECKOUT_BUSY:
    "Checkout batch queue reached capacity or timed out waiting to commit. Retry with the exact same Idempotency-Key and payload.",
  RESERVATION_UNAVAILABLE:
    "Redis provisional reservation service is unavailable. Retry with the same key or check /ready.",
  SERVICE_UNAVAILABLE:
    "Backend API or backing dependency (PostgreSQL/Redis) is unavailable. Check service health before retrying with the same key.",
  BACKEND_UNREACHABLE:
    "Could not reach the local SwiftCart API through the proxy. Verify the API container or process on 127.0.0.1:3100.",
  NOT_FOUND: "Route not found on the backend API.",
};

export function explainErrorCode(code: string | undefined): string {
  if (!code) return "Unexpected error while communicating with the backend.";
  return (
    ERROR_EXPLANATIONS[code] ??
    `Backend returned error code ${code}. Inspect the response status and request ID.`
  );
}
