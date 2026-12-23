import type { ApiError as ApiErrorBody } from '@expense/shared';

/** An error the UI can show directly: a server message or a plain-language network failure. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

// ---- Slow request tracking ---------------------------------------------
// Free hosting puts the API to sleep when idle and the first request can take
// up to a minute. Components subscribe to this to show a "waking up" notice.

const SLOW_AFTER_MS = 3000;
let slowCount = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const slowRequests = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => slowCount > 0,
};

// ---- Request helper -----------------------------------------------------

const TIMEOUT_MS = 75_000;

type Body = Record<string, unknown> | unknown[] | FormData;

export async function api<T>(path: string, options: { method?: string; body?: Body; signal?: AbortSignal } = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), TIMEOUT_MS);
  options.signal?.addEventListener('abort', () => controller.abort(options.signal?.reason));

  let markedSlow = false;
  const slowTimer = setTimeout(() => {
    markedSlow = true;
    slowCount++;
    emit();
  }, SLOW_AFTER_MS);

  const isForm = options.body instanceof FormData;
  try {
    const res = await fetch(`/api${path}`, {
      method: options.method ?? (options.body ? 'POST' : 'GET'),
      credentials: 'same-origin',
      headers: options.body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: isForm ? (options.body as FormData) : options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Proxies and hosting platforms can return HTML error pages.
    }

    if (!res.ok) {
      const err = (data as ApiErrorBody | null)?.error;
      throw new ApiError(
        res.status,
        err?.code ?? 'http_error',
        err?.message ?? (res.status >= 500 ? 'The server had a problem. Please try again.' : `Request failed (${res.status})`),
        err?.details,
      );
    }
    return data as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (controller.signal.aborted && controller.signal.reason?.name === 'TimeoutError') {
      throw new ApiError(0, 'timeout', 'The server took too long to respond. Please try again.');
    }
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'network', "Couldn't reach the server. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
    clearTimeout(slowTimer);
    if (markedSlow) {
      slowCount--;
      emit();
    }
  }
}

export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : 'Something went wrong';
