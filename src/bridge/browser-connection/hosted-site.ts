import type { BrowserBridgeFailure } from '../browser-extension-bridge';

export type HostedSiteDashboard = {
  target?: string;
  domains: {
    hostname: string;
    verified: boolean;
    statusOnly?: true;
    verification?: string;
    netlifyApex?: true;
  }[];
};

export type HostedSiteBridgeReply =
  | BrowserBridgeFailure
  | {
      ok: true;
      siteId: string;
      zoneName?: string;
      hostname?: string;
      dashboard?: HostedSiteDashboard;
    };
