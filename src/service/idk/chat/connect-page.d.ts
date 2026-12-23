/* Generated: do not edit. */
export type HostId = 'claude' | 'chatgpt' | 'codex';
export type HostConfig = {
  state: 'available' | 'connected' | 'unavailable' | 'needs-admin';
  href?: string;
  kind?: 'web' | 'app';
  scope?: 'product' | 'account';
  requestText?: string;
};
/** What differs from the app's built-in config. */
export type ConnectOverrides = {
  signedIn?: boolean;
  signInHref?: string;
  helpHref?: string;
  canVerify?: boolean;
  hosts?: Partial<Record<HostId, HostConfig>>;
};
export declare function isPageRequest(request: { method: string; headers: { get(name: string): string | null } }): boolean;
export declare function connectPageCsp(nonce: string): string;
export declare function connectPage(options: { nonce: string; overrides?: ConnectOverrides }): string;
