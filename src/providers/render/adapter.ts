import type {
  RenderBridgeCommand,
  RenderBridgeReply,
} from '../../bridge/browser-connection/render';
import { chrome, runDashboardScript } from '../../browser';
import {
  isHostname,
  parseStartHostname,
  type ProviderAdapter,
  type ProviderAttempt,
  type ReviewAttempt,
} from '../adapter';
import { inspectRenderDashboard, prepareRenderDashboard } from './dashboard';

type RenderAttempt = ReviewAttempt & {
  provider: 'render';
  serviceId: string;
  resourceId?: string;
  path: string;
  hostname?: string;
};

type RenderVerification = Extract<
  RenderBridgeCommand,
  { action: 'refresh' }
>['expected'];

const serviceOverview = /^\/(?:web|static)\/srv-[a-z0-9]{20}\/?$/;
const serviceSettings = /^\/(?:web|static)\/(srv-[a-z0-9]{20})\/settings\/?$/;

function isRenderAttempt(attempt: ProviderAttempt): attempt is RenderAttempt {
  return (
    attempt.provider === 'render' &&
    'serviceId' in attempt &&
    'path' in attempt &&
    typeof attempt.serviceId === 'string' &&
    typeof attempt.path === 'string' &&
    (!attempt.resourceId || attempt.resourceId === attempt.serviceId) &&
    serviceSettings.exec(attempt.path)?.[1] === attempt.serviceId
  );
}

function renderHostnames(hostname: string, zoneName?: string) {
  const www = zoneName && `www.${zoneName}`;
  return zoneName && www && (hostname === zoneName || hostname === www)
    ? [zoneName, www]
    : [hostname];
}

export function renderAdapter(origin: string): ProviderAdapter {
  const inspect = (
    tabId: number,
    attempt: RenderAttempt,
    verify?: RenderVerification,
  ) =>
    runDashboardScript(tabId, origin, inspectRenderDashboard, {
      origin,
      path: attempt.path,
      zoneName: attempt.zoneName,
      verify,
    });
  const matches = (url: URL, attempt: ProviderAttempt) =>
    isRenderAttempt(attempt) &&
    url.origin === origin &&
    url.pathname === attempt.path;

  return {
    supportsHostnameStart: true,
    parseStart: parseStartHostname,
    bind(url, common, options): RenderAttempt | undefined {
      if (url.origin !== origin) return;
      const serviceId = serviceSettings.exec(url.pathname)?.[1];
      if (!serviceId) return;
      const { hostname } = (options ?? {}) as { hostname?: string };
      return {
        ...common,
        provider: 'render',
        serviceId,
        resourceId: serviceId,
        path: url.pathname,
        ...(hostname && { hostname }),
      };
    },
    async targetUrl(url) {
      if (url.origin === origin && serviceOverview.test(url.pathname))
        return new URL(
          `${url.pathname.replace(/\/$/, '')}/settings#custom-domains`,
          origin,
        );
    },
    matches,
    async ready(tabId, attempt) {
      if (!isRenderAttempt(attempt) || !attempt.zoneName) return false;
      const dashboard = await inspect(tabId, attempt);
      if (!dashboard?.domains.length) return false;
      return (
        !attempt.hostname ||
        renderHostnames(attempt.hostname, attempt.zoneName).every((host) =>
          dashboard.domains.some(({ hostname }) => hostname === host),
        )
      );
    },
    async prepare(tabId, attempt) {
      if (!isRenderAttempt(attempt) || !attempt.hostname) return;
      return runDashboardScript(tabId, origin, prepareRenderDashboard, {
        origin,
        path: attempt.path,
        hostname: attempt.hostname,
        hostnames: renderHostnames(attempt.hostname, attempt.zoneName),
      });
    },
    async review(
      { tabId, isCurrent },
      attempt,
      { action, expected },
    ): Promise<RenderBridgeReply> {
      if (
        !isRenderAttempt(attempt) ||
        (action !== 'inspect' && action !== 'focus' && action !== 'refresh')
      )
        return { ok: false, reason: 'wrong-tab' };
      const tabMatches = async () => {
        const { url, pendingUrl } = await chrome.tabs.get(tabId);
        return (
          !!url &&
          (!pendingUrl || pendingUrl === url) &&
          matches(new URL(url), attempt)
        );
      };
      if (!(await tabMatches())) return { ok: false, reason: 'wrong-tab' };
      const { serviceId, zoneName, hostname } = attempt;
      const reply = {
        ok: true as const,
        serviceId,
        zoneName,
        hostname,
        canVerify: true as const,
      };
      if (action === 'focus') {
        await chrome.tabs.update(tabId, { active: true });
        return reply;
      }
      const verify =
        action === 'refresh'
          ? renderVerification(attempt, expected)
          : undefined;
      if (action === 'refresh' && !verify)
        return { ok: false, reason: 'wrong-tab' };
      if (!(await isCurrent())) return { ok: false, reason: 'expired' };
      const dashboard = await inspect(tabId, attempt, verify);
      if (!(await tabMatches())) return { ok: false, reason: 'wrong-tab' };
      if (!(await isCurrent())) return { ok: false, reason: 'expired' };
      return { ...reply, dashboard };
    },
  };
}

function renderVerification(
  attempt: RenderAttempt,
  expected: unknown,
): RenderVerification | undefined {
  if (!expected || typeof expected !== 'object') return;
  const { hostname, target, redirectFrom } =
    expected as Partial<RenderVerification>;
  if (
    !isHostname(hostname) ||
    !isHostname(target) ||
    (attempt.hostname && attempt.hostname !== hostname) ||
    (attempt.zoneName &&
      hostname !== attempt.zoneName &&
      !hostname.endsWith(`.${attempt.zoneName}`))
  )
    return;
  if (
    redirectFrom !== undefined &&
    (!isHostname(redirectFrom) ||
      (redirectFrom !== `www.${hostname}` &&
        hostname !== `www.${redirectFrom}`) ||
      (attempt.zoneName &&
        hostname !== attempt.zoneName &&
        redirectFrom !== attempt.zoneName))
  )
    return;
  return { hostname, target, redirectFrom };
}
