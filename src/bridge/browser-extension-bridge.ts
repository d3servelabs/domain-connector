import type { BrowserConnectionProvider } from './browser-connection-providers';

export const browserConnectionBridgeVersion = 1;
export const browserConnectionStartPath = '/domains/connect/start';
export const browserConnectionCapabilitiesCommand = {
  action: 'capabilities',
  version: browserConnectionBridgeVersion,
} as const;

export type BrowserConnectionCapabilities = {
  ok: true;
  providers: readonly BrowserConnectionProvider[];
  hostnameProviders?: readonly BrowserConnectionProvider[];
  apexProviders?: readonly BrowserConnectionProvider[];
};

export type BrowserBridgeFailure = {
  ok: false;
  reason: 'expired' | 'wrong-tab' | 'busy' | 'interrupted';
};

export type BrowserConnectionStartInput = {
  provider: BrowserConnectionProvider;
  zoneName: string;
} & Record<string, unknown>;

export type BrowserConnectionStartCommand = BrowserConnectionStartInput & {
  action: 'start';
  version: typeof browserConnectionBridgeVersion;
};

export type BrowserConnectionStartReply =
  | { ok: true; launchId: string }
  | BrowserBridgeFailure;

export type BrowserConnectionLaunchCommand = {
  action: 'launch-status' | 'cancel-launch' | 'focus-launch';
  version: typeof browserConnectionBridgeVersion;
  launchId: string;
};

export type BrowserConnectionLaunchReply =
  | { ok: true; reviewPath?: string; needsProviderInput?: true }
  | BrowserBridgeFailure;

export type * from './browser-connection/resend';
export type * from './browser-connection/render';
export type * from './browser-connection/vercel';
