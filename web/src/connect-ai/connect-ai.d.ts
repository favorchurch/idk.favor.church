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
/** The app's built-in link for each host, for marking one of them connected. */
export declare const hosts: Record<HostId, HostConfig>;
