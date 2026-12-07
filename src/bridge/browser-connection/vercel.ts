import type { BrowserBridgeFailure } from '../browser-extension-bridge';

export type VercelProject = { team: string; project: string };
export type VercelHostname = {
  zoneName: string;
  hostname: string;
  redirectFrom?: string;
};
export type VercelRecord = {
  type: 'A' | 'CNAME' | 'TXT';
  name: string;
  value: string;
};

export type VercelDashboardState =
  | {
      kind: 'detached' | 'submitted' | 'working' | 'sign-in' | 'challenge';
      detail?: string;
    }
  | {
      kind: 'valid';
      records?: VercelRecord[];
      configuredHosts?: string[];
      httpsReady?: boolean;
    }
  | {
      kind: 'attached';
      records: VercelRecord[];
      configuredHosts?: string[];
    }
  | { kind: 'unsupported'; detail: string };

export type VercelBridgeCommand =
  | { action: 'context' | 'focus' | 'inspect' | 'refresh' | 'reset' | 'finish' }
  | ({ action: 'attach' | 'recover' | 'resume' } & VercelHostname);

export type VercelBridgeReply =
  | {
      ok: true;
      project: VercelProject;
      selection: VercelHostname | null;
      zoneName?: string;
      websiteAddresses?: true;
      deferReviewFocus?: true;
      website?: VercelHostname;
      dashboard?: VercelDashboardState;
    }
  | BrowserBridgeFailure;
