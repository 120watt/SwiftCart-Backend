import { ApiError } from "../lib/apiClient";
import { explainErrorCode } from "../lib/format";

export function ErrorBanner({
  error,
  onDismiss,
}: {
  error: unknown;
  onDismiss?: () => void;
}) {
  if (!error) return null;

  const isApi = error instanceof ApiError;
  const code = isApi ? error.code : undefined;
  const status = isApi ? error.status : null;
  const requestId = isApi ? error.requestId : null;
  const retryAfter = isApi ? error.retryAfterSeconds : undefined;

  const isConflict = status === 409;
  const noticeClass = isConflict ? "notice notice-warn" : "notice notice-err";
  const message = isApi
    ? explainErrorCode(code)
    : error instanceof Error
      ? error.message
      : "Request failed";

  return (
    <div className={noticeClass} role="alert">
      <div
        className="row"
        style={{ justifyContent: "space-between", alignItems: "flex-start" }}
      >
        <div>
          <div className="row" style={{ gap: 6, marginBottom: 4 }}>
            {code && <span className="badge">{code}</span>}
            {status !== null && status > 0 && (
              <span className="mono" style={{ fontSize: 12 }}>
                HTTP {status}
              </span>
            )}
            {retryAfter !== undefined && (
              <span className="mono" style={{ fontSize: 12 }}>
                Retry-After: {retryAfter}s
              </span>
            )}
          </div>
          <div>{message}</div>
          {requestId && (
            <div className="mono muted" style={{ fontSize: 11.5, marginTop: 4 }}>
              X-Request-Id: {requestId}
            </div>
          )}
        </div>
        {onDismiss && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={onDismiss}
            aria-label="Dismiss error"
          >
            Dismiss
          </button>
        )}
      </div>
    </div>
  );
}
