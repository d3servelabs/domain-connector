import type { BrowserBridgeFailure } from '../browser-extension-bridge';

export type ResendRecordRow = {
  name: string;
  type: 'CNAME' | 'MX' | 'TXT';
  value: string;
  priority?: string;
};

export type ResendDashboardRecords = {
  hostname: string;
  records: ResendRecordRow[];
};

export type ResendBrowserState =
  | ({
      kind: 'records' | 'verified';
      verificationRequested?: boolean;
    } & ResendDashboardRecords)
  | { kind: 'pending' }
  | { kind: 'unavailable'; hostname?: string };

export type ResendBridgeCommand =
  | { action: 'inspect' | 'focus' }
  | { action: 'refresh'; expected: ResendDashboardRecords };

export type ResendBridgeReply =
  | {
      ok: true;
      domainId: string;
      zoneName?: string;
      dashboard?: ResendBrowserState;
    }
  | BrowserBridgeFailure;
