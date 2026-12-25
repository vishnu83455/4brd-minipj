export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number | null, readonly requestId?: string) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

type UnauthorizedListener = (token: string) => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();
export function subscribeUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => { unauthorizedListeners.delete(listener); };
}

export async function apiRequest<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    token?: string | null;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const target = new URL(url, window.location.origin);
  if (!url.startsWith('/api/') || target.origin !== window.location.origin || !target.pathname.startsWith('/api/')) {
    throw new ApiRequestError('Only same-origin local API requests are permitted.', null);
  }
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = 'Bearer ' + options.token;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  else options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, options.timeoutMs ?? 120000);
  try {
    const response = await fetch(target.href, {
      method, headers, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      signal: controller.signal,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    if (response.status === 401 && options.token) {
      for (const listener of unauthorizedListeners) listener(options.token);
    }
    let data: any;
    try {
      if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) throw new Error('Non-JSON response');
      data = await response.json();
    } catch {
      throw new ApiRequestError('The local server returned an invalid API response (' + response.status + ').', response.status);
    }
    if (!response.ok) {
      const requestId = typeof data?.requestId === 'string' ? data.requestId : undefined;
      const message = typeof data?.error === 'string' ? data.error : 'Request failed (' + response.status + ')';
      throw new ApiRequestError(message + (requestId ? ' [Reference: ' + requestId + ']' : ''), response.status, requestId);
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    const suffix = method === 'GET' ? ' Refresh after reconnecting.' : ' The outcome may be unknown; check recorded data before retrying.';
    if (controller.signal.aborted) throw new ApiRequestError((options.signal?.aborted ? 'Request cancelled.' : 'Local request timed out.') + suffix, null);
    throw new ApiRequestError('Could not reach the local workstation.' + suffix, null);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
