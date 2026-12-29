import type { ReactElement } from 'react';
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
export declare function ConnectAi(props: {
  variant?: 'nav' | 'icon' | 'row' | 'page';
  placement?: 'bottom-start' | 'bottom-end' | 'right-start';
  look?: string;
  /** On a light dialog rather than the app's own navigation. */
  surface?: 'sheet';
  className?: string;
  config?: ConnectOverrides;
}): ReactElement;
