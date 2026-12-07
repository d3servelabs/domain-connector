import type { BrowserBridgeFailure } from '../browser-extension-bridge';

export type RenderDashboard = {
  target: string;
  domains: { hostname: string; verified: boolean }[];
  verificationRequested?: true;
};

export type RenderBridgeCommand =
  | { action: 'inspect' | 'focus' }
  | {
      action: 'refresh';
      expected: { hostname: string; target: string; redirectFrom?: string };
    };

export type RenderBridgeReply =
  | BrowserBridgeFailure
  | {
      ok: true;
      serviceId: string;
      zoneName?: string;
      hostname?: string;
      canVerify?: true;
      dashboard?: RenderDashboard;
    };
