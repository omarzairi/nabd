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
  authorization(): Record<string, string> {
    const token = source();
    return token ? { Authorization: `Bearer ${token}` } : {};
  },
};
