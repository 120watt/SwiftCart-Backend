import { observeQuota } from "./orderPolling";
import { clearAuthSession, getAuthSession } from "./authStore";
import { recordInspectedRequest } from "./inspectorStore";

export type OrderStatus =
  | "PENDING"
  | "PROCESSING"
  | "CONFIRMED"
  | "FAILED"
  | "CANCELLED";

export interface Product {
  id: number;
  name: string;
  category: string;
  price: number;
  available: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  limit: number;
}

export interface RegisterResponse {
  id: number;
  email: string;
  role: "customer";
}

export interface LoginResponse {
  token: string;
  id: number;
  role: "customer" | "admin";
}

export interface CartLine {
  productId: number;
  name: string;
  price: number;
  quantity: number;
  subtotal: number;
}

export interface CartResponse {
  items: CartLine[];
  total: number;
}

export interface CartMutationResponse {
  productId: number;
  quantity: number;
}

export interface CheckoutRequest {
  productId: number;
  quantity: number;
  expectedPrice: number;
}

export interface CheckoutResponse {
  id: number;
  status: OrderStatus;
  replayed: boolean;
}

export interface Order {
  id: number;
  productId: number;
  quantity: number;
  unitPrice: number;
  status: OrderStatus;
  createdAt: string;
  completedAt: string | null;
}

export interface HealthResponse {
  status: string;
  service: string;
}

export interface ReadyResponse {
  ready: boolean;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public requestId: string | null,
    public durationMs: number,
    public retryAfterSeconds?: number,
    public body?: unknown,
  ) {
    super(code);
    this.name = "ApiError";
  }
}

export interface RequestMeta<T> {
  remainingRequests?: number;
  data: T;
  status: number;
  requestId: string | null;
  durationMs: number;
}

function parseRetryAfter(headers: Headers): number | undefined {
  const retryAfter = headers.get("Retry-After");
  if (retryAfter) {
    const num = Number(retryAfter);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  // express-rate-limit draft-7 sends RateLimit: limit=..., remaining=..., reset=<seconds>
  const rateLimit = headers.get("RateLimit");
  if (rateLimit) {
    const match = /reset=(\d+)/i.exec(rateLimit);
    if (match) return Number(match[1]);
  }
  return undefined;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  token?: string | null;
  useSessionToken?: boolean;
  headers?: Record<string, string>;
  source?: "storefront" | "lab" | "console";
  skipInspector?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function requestWithMeta<T>(
  endpoint: string,
  options: RequestOptions = {},
): Promise<RequestMeta<T>> {
  const {
    method = "GET",
    body,
    token,
    useSessionToken = true,
    headers = {},
    source = "storefront",
    skipInspector = false,
    timeoutMs = 15000,
  } = options;

  const session = useSessionToken ? getAuthSession() : null;
  const authToken = token ?? session?.token ?? null;

  const finalHeaders: Record<string, string> = { ...headers };
  if (body !== undefined) {
    finalHeaders["Content-Type"] = "application/json";
  }
  if (authToken) {
    finalHeaders["Authorization"] = `Bearer ${authToken}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  const owner = getAuthSession();
  const inspect = () => !skipInspector && getAuthSession() === owner;
  let text = "";
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method,
      headers: finalHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: options.signal
        ? AbortSignal.any([options.signal, controller.signal])
        : controller.signal,
      redirect: "error",
    });
    if (endpoint.startsWith("/api/v1/") && !endpoint.startsWith("/api/v1/auth/")) {
      observeQuota(response.headers, response.status === 429
        ? parseRetryAfter(response.headers) ?? 5 : undefined);
    }
    if (response.status !== 204) text = await response.text();
  } catch (err) {
    clearTimeout(timer);
    const durationMs = Math.round((performance.now() - started) * 10) / 10;
    const isTimeout = err instanceof DOMException && err.name === "AbortError";
    const code = isTimeout ? "SERVICE_UNAVAILABLE" : "BACKEND_UNREACHABLE";
    if (inspect() && !options.signal?.aborted) {
      recordInspectedRequest({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        method,
        endpoint,
        idempotencyKey: headers["Idempotency-Key"],
        sanitizedRequestBody: body,
        status: null,
        responseBody: { error: code },
        durationMs,
        requestId: null,
        errorCode: code,
        source,
      });
    }
    throw new ApiError(0, code, null, durationMs);
  } finally {
    clearTimeout(timer);
  }

  const durationMs = Math.round((performance.now() - started) * 10) / 10;
  const requestId = response.headers.get("X-Request-Id");

  let parsedBody: unknown = null;
  if (text) {
    try {
      parsedBody = JSON.parse(text);
    } catch {
      parsedBody = text;
    }
  }

  const isProxyUpstreamDown =
    !response.ok &&
    !requestId &&
    (parsedBody === null || parsedBody === "") &&
    (response.status === 500 ||
      response.status === 502 ||
      response.status === 504);

  const errorCode = isProxyUpstreamDown
    ? "BACKEND_UNREACHABLE"
    : !response.ok &&
        parsedBody &&
        typeof parsedBody === "object" &&
        "error" in parsedBody &&
        typeof (parsedBody as { error: unknown }).error === "string"
      ? (parsedBody as { error: string }).error
      : !response.ok
        ? `HTTP_${response.status}`
        : undefined;

  if (inspect()) {
    recordInspectedRequest({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      method,
      endpoint,
      idempotencyKey: headers["Idempotency-Key"],
      sanitizedRequestBody: body,
      status: response.status,
      responseBody: parsedBody,
      durationMs,
      requestId,
      errorCode,
      source,
    });
  }

  if (!response.ok) {
    // Clear active session if our own bearer token was rejected as UNAUTHORIZED.
    if (
      response.status === 401 &&
      errorCode === "UNAUTHORIZED" &&
      useSessionToken &&
      !token &&
      session && getAuthSession() === session
    ) {
      clearAuthSession();
    }
    const retryAfterSeconds =
      response.status === 429 ? parseRetryAfter(response.headers) : undefined;
    throw new ApiError(
      response.status,
      errorCode ?? "SERVICE_UNAVAILABLE",
      requestId,
      durationMs,
      retryAfterSeconds,
      parsedBody,
    );
  }

  if (endpoint === "/api/v1/checkout") {
    const order = parsedBody as Partial<CheckoutResponse> | null;
    if (response.status !== 202 || !Number.isSafeInteger(order?.id) ||
        !order?.status || typeof order.replayed !== "boolean") {
      throw new ApiError(0, "INVALID_RESPONSE", requestId, durationMs);
    }
  }

  const quota = /remaining=(\d+)/i.exec(response.headers.get("RateLimit") ?? "");
  return {
    remainingRequests: quota ? Number(quota[1]) : undefined,
    data: parsedBody as T,
    status: response.status,
    requestId,
    durationMs,
  };
}

export const api = {
  health: () =>
    requestWithMeta<HealthResponse>("/health", {
      useSessionToken: false,
      skipInspector: true,
      timeoutMs: 3000,
    }),

  ready: async (): Promise<RequestMeta<ReadyResponse>> => {
    const started = performance.now();
    let res: Response;
    try {
      res = await fetch("/ready", {
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      const durationMs = Math.round((performance.now() - started) * 10) / 10;
      throw new ApiError(0, "BACKEND_UNREACHABLE", null, durationMs);
    }
    const durationMs = Math.round((performance.now() - started) * 10) / 10;
    const requestId = res.headers.get("X-Request-Id");
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ApiError(
          res.status,
          res.ok ? "INVALID_RESPONSE" : `HTTP_${res.status}`,
          requestId,
          durationMs,
          undefined,
          text,
        );
      }
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as { ready?: unknown }).ready !== "boolean"
    ) {
      throw new ApiError(
        res.status,
        res.ok ? "INVALID_RESPONSE" : `HTTP_${res.status}`,
        requestId,
        durationMs,
        undefined,
        parsed,
      );
    }
    return {
      data: parsed as ReadyResponse,
      status: res.status,
      requestId,
      durationMs,
    };
  },

  register: (
    email: string,
    password: string,
    source: "storefront" | "lab" = "storefront",
  ) =>
    requestWithMeta<RegisterResponse>("/api/v1/auth/register", {
      method: "POST",
      body: { email, password },
      useSessionToken: false,
      source,
    }),

  login: (
    email: string,
    password: string,
    source: "storefront" | "lab" = "storefront",
  ) =>
    requestWithMeta<LoginResponse>("/api/v1/auth/login", {
      method: "POST",
      body: { email, password },
      useSessionToken: false,
      source,
    }),

  listProducts: (params: {
    page?: number;
    limit?: number;
    category?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.category?.trim()) qs.set("category", params.category.trim());
    if (params.q?.trim()) qs.set("q", params.q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestWithMeta<PaginatedResponse<Product>>(
      `/api/v1/products${suffix}`,
      { useSessionToken: false },
    );
  },

  getProduct: (id: number, source: "storefront" | "lab" = "storefront") =>
    requestWithMeta<Product>(`/api/v1/products/${id}`, {
      useSessionToken: false,
      source,
    }),

  restockProduct: (id: number, quantity: number) =>
    requestWithMeta<null>(`/api/v1/admin/products/${id}/restock`, {
      method: "POST",
      body: { quantity },
    }),

  getCart: () => requestWithMeta<CartResponse>("/api/v1/cart"),

  addCartItem: (productId: number, quantity: number) =>
    requestWithMeta<CartMutationResponse>("/api/v1/cart/items", {
      method: "POST",
      body: { productId, quantity },
    }),

  updateCartItem: (productId: number, quantity: number) =>
    requestWithMeta<CartMutationResponse>(`/api/v1/cart/items/${productId}`, {
      method: "PATCH",
      body: { quantity },
    }),

  removeCartItem: (productId: number) =>
    requestWithMeta<null>(`/api/v1/cart/items/${productId}`, {
      method: "DELETE",
    }),

  checkout: (
    payload: CheckoutRequest,
    idempotencyKey: string,
    options?: {
      token?: string;
      source?: "storefront" | "lab";
      skipInspector?: boolean;
    },
  ) =>
    requestWithMeta<CheckoutResponse>("/api/v1/checkout", {
      method: "POST",
      body: payload,
      headers: { "Idempotency-Key": idempotencyKey },
      token: options?.token,
      useSessionToken: !options?.token,
      source: options?.source ?? "storefront",
      skipInspector: options?.skipInspector,
    }),

  listOrders: (page = 1, limit = 20, signal?: AbortSignal, token?: string) =>
    requestWithMeta<PaginatedResponse<Order>>(
      `/api/v1/orders?page=${page}&limit=${limit}`,
      { signal, token, useSessionToken: !token, skipInspector: !!token },
    ),

  getOrder: (
    id: number,
    options?: {
      signal?: AbortSignal;
      token?: string;
      source?: "storefront" | "lab";
      skipInspector?: boolean;
    },
  ) =>
    requestWithMeta<Order>(`/api/v1/orders/${id}`, {
      signal: options?.signal,
      token: options?.token,
      useSessionToken: !options?.token,
      source: options?.source ?? "storefront",
      skipInspector: options?.skipInspector,
    }),

  cancelOrder: (
    id: number,
    options?: { token?: string; source?: "storefront" | "lab" },
  ) =>
    requestWithMeta<null>(`/api/v1/orders/${id}/cancel`, {
      method: "POST",
      token: options?.token,
      useSessionToken: !options?.token,
      source: options?.source ?? "storefront",
    }),
};
