import { render, screen } from "@testing-library/react";
import { describe, expect, it, beforeEach } from "vitest";
import { ApiError } from "../../src/lib/apiClient";
import {
  explainErrorCode,
  formatInr,
  utf8ByteLength,
} from "../../src/lib/format";
import {
  clearInspectedRequests,
  recordInspectedRequest,
  useInspectedRequests,
} from "../../src/lib/inspectorStore";
import { ErrorBanner } from "../../src/components/ErrorBanner";

function InspectorProbe() {
  const list = useInspectedRequests();
  return <pre data-testid="probe">{JSON.stringify(list)}</pre>;
}

describe("formatters and error handling", () => {
  beforeEach(() => {
    clearInspectedRequests();
  });

  it("formats paise accurately as INR", () => {
    expect(formatInr(10000)).toContain("100.00");
    expect(formatInr(3001)).toContain("30.01");
  });

  it("measures UTF-8 byte length for bcrypt 72-byte limit", () => {
    expect(utf8ByteLength("a".repeat(72))).toBe(72);
    expect(utf8ByteLength("á".repeat(37))).toBe(74);
  });

  it("renders ErrorBanner with conflict styling, code, X-Request-Id, and Retry-After", () => {
    const err = new ApiError(409, "IDEMPOTENCY_CONFLICT", "req-123", 12);
    const { rerender } = render(<ErrorBanner error={err} />);
    expect(screen.getByRole("alert")).toHaveClass("notice-warn");
    expect(screen.getByText("IDEMPOTENCY_CONFLICT")).toBeInTheDocument();
    expect(screen.getByText(/req-123/)).toBeInTheDocument();

    const rateErr = new ApiError(429, "RATE_LIMITED", "req-456", 5, 42);
    rerender(<ErrorBanner error={rateErr} />);
    expect(screen.getByRole("alert")).toHaveClass("notice-err");
    expect(screen.getByText(/Retry-After: 42s/)).toBeInTheDocument();
    expect(screen.getByText(explainErrorCode("RATE_LIMITED"))).toBeInTheDocument();
  });

  it("redacts passwords and tokens in inspectorStore", () => {
    recordInspectedRequest({
      id: "1",
      timestamp: new Date().toISOString(),
      method: "POST",
      endpoint: "/api/v1/auth/login",
      sanitizedRequestBody: {
        email: "customer@example.test",
        password: "my-secret-password",
      },
      status: 200,
      responseBody: { token: "jwt-secret-token", id: 2, role: "customer" },
      durationMs: 14,
      requestId: "req-1",
      source: "storefront",
    });

    render(<InspectorProbe />);
    const text = screen.getByTestId("probe").textContent ?? "";
    expect(text).not.toContain("my-secret-password");
    expect(text).not.toContain("jwt-secret-token");
    expect(text).toContain("[REDACTED]");
  });
});
