let memoryAuthToken: string | null = null;
let fetchInstalled = false;

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export function setAuthToken(token: string | null): void {
  memoryAuthToken = typeof token === 'string' && token.trim().length > 0 ? token.trim() : null;
}

function isSameOriginApiRequest(input: RequestInfo | URL): boolean {
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input.url;
    if (rawUrl.startsWith('/api/')) return true;
    const parsed = new URL(rawUrl, window.location.origin);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/**
 * Attaches the in-memory session Bearer token and credentials strictly to
 * same-origin /api/* requests so password-protected sessions continue to work
 * inside cross-site preview iframes even when browser cookie rules differ.
 */
export function installAuthFetch(): void {
  if (fetchInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  const nativeFetch = window.fetch.bind(window);
  const wrappedFetch: typeof window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isSameOriginApiRequest(input)) {
      return nativeFetch(input, init);
    }
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    if (memoryAuthToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${memoryAuthToken}`);
    }
    return nativeFetch(input, {
      ...init,
      headers,
      credentials: init?.credentials ?? 'include',
    });
  };

  try {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (descriptor && descriptor.writable) {
      window.fetch = wrappedFetch;
      fetchInstalled = true;
      return;
    }
    if (!descriptor || descriptor.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        writable: true,
        configurable: true,
        enumerable: descriptor?.enumerable ?? true,
      });
      fetchInstalled = true;
      return;
    }
    // In environments where window.fetch is non-configurable and getter-only,
    // leave it intact so startup never crashes; HttpOnly cookie auth still applies.
  } catch {
    // Graceful fallback: never block app bootstrap on locked global fetch descriptors.
  }
}
