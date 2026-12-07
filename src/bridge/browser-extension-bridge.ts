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

export const browserConnectionStoreLanes = {
  dev: {
    origin: 'https://namefi.dev',
    id: 'dlfdpjccinppdbmccgkgnbangfpmnhjj',
  },
  prod: {
    origin: 'https://namefi.io',
    id: 'cgdkhmbecnhlhfnmipakkjembhdpcdpc',
  },
} as const;

// Public manifest identity for reproducible unpacked GCE preview builds.
export const browserConnectionPreviewExtension = {
  id: 'fhloinmnjlcddnfaambpbahgjaepkdjp',
  publicKey:
    'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEArLSNrYuWvZ1E7dF1qH9kiUUBSQKjIP87jj+zzKHWL+1PBVHBa+sgOZU8P8YRzQu7G3hD+8cuSbRLIhsLvsu9rnvrDEv0UrtEPUTq82xEoN6mhqLQ2wA+rGwDVz+MdAll4+gDOkVf8FCSTegkQBfzRIrRon8RzOQO/SnNHYUMMsJPG5oWbcmW9w9npGqWrHV3F5zPM6cyTlzmW98wVuYGeUWRkT11xLWHOSi8zvoySVNPWEZhwa+poPYd1TcSg4w6YoeSmPKR4h1KdgzjYf4fD7J7AbiYQ9NjHkCJ5dJYFJbjeHdiLZ9thrDIkNZk7ax/1l2wDkuPqhSLOEt9djO/dwIDAQAB',
} as const;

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
