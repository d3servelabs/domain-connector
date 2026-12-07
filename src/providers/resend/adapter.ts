import type {
  ResendBridgeReply,
  ResendDashboardRecords,
} from '../../bridge/browser-extension-bridge';
import { chrome, runDashboardScript } from '../../browser';
import {
  parseStartHostname,
  type ProviderAdapter,
  type ReviewAttempt,
} from '../adapter';
import { prepareResendDashboard, runResendDashboard } from './dashboard';

type ResendAttempt = ReviewAttempt & {
  provider: 'resend';
  domainId: string;
  hostname?: string;
};

const resendDomainPath =
  /^\/domains\/(?:add\/)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

function isResendEvidence(value: unknown): value is ResendDashboardRecords {
  if (typeof value !== 'object' || value === null) return false;
  const { hostname, records } = value as Partial<ResendDashboardRecords>;
  return (
    typeof hostname === 'string' &&
    hostname.length <= 253 &&
    Array.isArray(records) &&
    records.length >= 3 &&
    records.length <= 4 &&
    records.every(
      (row) =>
        row &&
        typeof row.name === 'string' &&
        typeof row.value === 'string' &&
        (row.type === 'CNAME' || row.type === 'MX' || row.type === 'TXT'),
    )
  );
}

export function resendAdapter(origin: string): ProviderAdapter {
  return {
    supportsHostnameStart: true,
    parseStart: parseStartHostname,
    bind(url, common, options): ResendAttempt | undefined {
      if (url.origin !== origin) return;
      const domainId = resendDomainPath.exec(url.pathname)?.[1];
      if (!domainId) return;
      const { hostname } = (options ?? {}) as { hostname?: string };
      return {
        ...common,
        provider: 'resend',
        domainId,
        ...(hostname && { hostname }),
      };
    },
    async targetUrl(url, tabId, options) {
      const { hostname } = (options ?? {}) as { hostname?: string };
      if (
        !hostname ||
        url.origin !== origin ||
        (url.pathname !== '/domains' && url.pathname !== '/domains/add')
      )
        return;
      const destination = await runDashboardScript(
        tabId,
        origin,
        prepareResendDashboard,
        {
          origin,
          path: url.pathname,
          hostname,
          savedDomainPath: resendDomainPath.source,
        },
      );
      if (!destination) return;
      const target = new URL(destination);
      if (target.origin === origin && resendDomainPath.test(target.pathname))
        return target;
    },
    async ready(tabId, attempt) {
      if (
        attempt.provider !== 'resend' ||
        !('domainId' in attempt) ||
        typeof attempt.domainId !== 'string'
      )
        return false;
      if (!('hostname' in attempt) || attempt.hostname === undefined)
        return true;
      if (typeof attempt.hostname !== 'string') return false;
      const dashboard = await runDashboardScript(
        tabId,
        origin,
        runResendDashboard,
        'inspect',
        {
          origin,
          domainId: attempt.domainId,
          guided: attempt.guided,
          hostname: attempt.hostname,
        },
      );
      return Boolean(
        dashboard &&
          'hostname' in dashboard &&
          dashboard.hostname === attempt.hostname &&
          (dashboard.kind === 'unavailable' || isResendEvidence(dashboard)),
      );
    },
    matches(url, attempt) {
      return (
        attempt.provider === 'resend' &&
        'domainId' in attempt &&
        url.origin === origin &&
        resendDomainPath.exec(url.pathname)?.[1] === attempt.domainId
      );
    },
    async review(
      { tabId, isCurrent },
      attempt,
      value,
    ): Promise<ResendBridgeReply> {
      if (
        attempt.provider !== 'resend' ||
        !('domainId' in attempt) ||
        typeof attempt.domainId !== 'string'
      )
        return { ok: false, reason: 'wrong-tab' };
      const { action } = value;
      const reply = {
        ok: true as const,
        domainId: attempt.domainId,
        zoneName: attempt.zoneName,
      };
      if (action === 'focus') {
        await chrome.tabs.update(tabId, { active: true });
        return reply;
      }
      const expected =
        action === 'refresh' && isResendEvidence(value.expected)
          ? value.expected
          : undefined;
      const hostname =
        'hostname' in attempt && typeof attempt.hostname === 'string'
          ? attempt.hostname
          : undefined;
      if (
        (action !== 'inspect' && (action !== 'refresh' || !expected)) ||
        (expected && hostname && expected.hostname !== hostname) ||
        (expected &&
          attempt.zoneName &&
          expected.hostname !== attempt.zoneName &&
          !expected.hostname.endsWith(`.${attempt.zoneName}`))
      )
        return { ok: false, reason: 'wrong-tab' };
      if (!(await isCurrent())) return { ok: false, reason: 'expired' };
      const dashboard = await runDashboardScript(
        tabId,
        origin,
        runResendDashboard,
        action,
        {
          domainId: attempt.domainId,
          origin,
          guided: attempt.guided,
          hostname,
          expected,
        },
      );
      if (!(await isCurrent())) return { ok: false, reason: 'expired' };
      return { ...reply, dashboard };
    },
  };
}
