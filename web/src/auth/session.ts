/**
 * Access-token holder shared by the API clients (REST, GraphQL, gRPC-Web), which live outside React.
 * The auth provider keeps it in sync with the OIDC session; the token never leaves memory/sessionStorage.
 */
type TokenSource = () => string | null;

let source: TokenSource = () => null;
let onUnauthorized: () => void = () => {};

export const session = {
  /** Current access token, or `null` when signed out. */
  accessToken: (): string | null => source(),
  bind(next: TokenSource, unauthorized: () => void): void {
    source = next;
    onUnauthorized = unauthorized;
  },
  /** Called by API clients on HTTP 401 so the provider can restart the sign-in flow. */
  notifyUnauthorized(): void {
    onUnauthorized();
  },
  /** `fetch` that reports a 401 from the gateway, for clients that take a custom fetch (GraphQL, SSE). */
  fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const response = await globalThis.fetch(input, init);
    if (response.status === 401) onUnauthorized();
    return response;
  },
  authorization(): Record<string, string> {
    const token = source();
    return token ? { Authorization: `Bearer ${token}` } : {};
  },
};
