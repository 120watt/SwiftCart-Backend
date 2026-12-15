// One queue per tab for the order list, details and both labs. Leave room for
// checkout bursts and manual requests sharing the same IP-based quota.
let tail = Promise.resolve();
let nextRead = 0;
let resumeAt = 0;

export function observeQuota(headers: Headers, retrySeconds?: number) {
  const limit = headers.get("RateLimit") ?? "";
  const remaining = /remaining=(\d+)/i.exec(limit);
  const reset = /reset=(\d+)/i.exec(limit);
  if (retrySeconds !== undefined || (remaining && Number(remaining[1]) <= 20)) {
    const delay = retrySeconds ?? Number(reset?.[1] ?? 5);
    resumeAt = Math.max(resumeAt, Date.now() + Math.max(1, delay) * 1000);
  }
}

export function waitForPoll(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", stop, { once: true });
  });
}

export function pollOrder<T>(signal: AbortSignal, read: () => Promise<T>) {
  const pending = tail.then(async () => {
    while (true) {
      signal.throwIfAborted();
      const wait = Math.max(nextRead, resumeAt) - Date.now();
      if (wait <= 0) break;
      await waitForPoll(wait, signal);
    }
    nextRead = Date.now() + 350;
    return read();
  });
  tail = pending.then(() => undefined, () => undefined);
  return pending;
}
