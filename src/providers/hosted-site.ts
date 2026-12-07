import type {
  HostedSiteBridgeReply,
  HostedSiteDashboard,
} from '../bridge/browser-connection/hosted-site';
import {
  supportsHostedSiteAddress,
  type HostedSiteProvider,
} from '../bridge/browser-connection-providers';
import { chrome, runDashboardScript } from '../browser';
import {
  isHostname,
  parseStartHostname,
  type DomainPreparation,
  type ProviderAdapter,
  type ProviderAttempt,
  type ReviewAttempt,
} from './adapter';

type DashboardLocation = {
  origin: string;
  path: string;
  zoneName?: string;
  hostname?: string;
};

type DashboardAdapter = {
  siteId(path: string): string | undefined;
  inspect(
    location: DashboardLocation,
  ): Promise<HostedSiteDashboard | undefined>;
  settingsPath?(path: string): string | undefined;
  projectSettingsPath?(
    location: DashboardLocation,
  ): Promise<string | undefined>;
  domainSettingsPath?(
    location: DashboardLocation & { hostname: string },
  ): Promise<string | undefined>;
  attach(
    location: DashboardLocation & { hostname: string },
  ): Promise<DomainPreparation>;
};

type HostedSiteAttempt = ReviewAttempt & {
  provider: HostedSiteProvider;
  siteId: string;
  path: string;
  hostname?: string;
};

export function hostedSiteAdapter(
  provider: HostedSiteProvider,
  origin: string,
  dashboard: DashboardAdapter,
): ProviderAdapter {
  function isAttempt(attempt: ProviderAttempt): attempt is HostedSiteAttempt {
    return (
      attempt.provider === provider &&
      'path' in attempt &&
      typeof attempt.path === 'string' &&
      'siteId' in attempt &&
      typeof attempt.siteId === 'string' &&
      dashboard.siteId(attempt.path) === attempt.siteId
    );
  }
  const matches = (url: URL, attempt: ProviderAttempt) =>
    isAttempt(attempt) &&
    url.origin === origin &&
    url.pathname === attempt.path;
  async function inspect(tabId: number, attempt: HostedSiteAttempt) {
    const observed = await runDashboardScript(
      tabId,
      origin,
      dashboard.inspect,
      {
        origin,
        path: attempt.path,
        zoneName: attempt.zoneName,
        hostname: attempt.hostname,
      },
    );
    if (!observed || !attempt.hostname) return observed;
    return {
      ...observed,
      domains: observed.domains.filter(
        ({ hostname }) => hostname === attempt.hostname,
      ),
    };
  }

  return {
    supportsHostnameStart: true,
    ...(provider === 'netlify' && { supportsApexStart: true }),
    parseStart(value, zoneName) {
      const options = parseStartHostname(value, zoneName);
      return options &&
        (!options.hostname ||
          supportsHostedSiteAddress(provider, zoneName, options.hostname))
        ? options
        : null;
    },
    bind(url, common, options) {
      if (url.origin !== origin) return;
      const path = url.pathname;
      const siteId = dashboard.siteId(path);
      const hostname =
        options && 'hostname' in options && typeof options.hostname === 'string'
          ? options.hostname
          : undefined;
      if (siteId)
        return {
          ...common,
          provider,
          path,
          siteId,
          resourceId: siteId,
          hostname,
        };
    },
    async targetUrl(url, tabId, options) {
      if (url.origin !== origin) return;
      const settings =
        dashboard.settingsPath?.(url.pathname) ??
        (dashboard.projectSettingsPath &&
          (await runDashboardScript(
            tabId,
            origin,
            dashboard.projectSettingsPath,
            {
              origin,
              path: url.pathname,
            },
          )));
      if (settings) return new URL(settings, origin);
      if (
        dashboard.domainSettingsPath &&
        options &&
        'hostname' in options &&
        typeof options.hostname === 'string'
      ) {
        const path = await runDashboardScript(
          tabId,
          origin,
          dashboard.domainSettingsPath,
          {
            origin,
            path: url.pathname,
            hostname: options.hostname,
          },
        );
        if (path) return new URL(path, origin);
      }
    },
    matches,
    async ready(tabId, attempt) {
      if (!isAttempt(attempt) || !attempt.zoneName) return false;
      const observation = await inspect(tabId, attempt);
      const { hostname: selectedHostname, zoneName } = attempt;
      if (selectedHostname)
        return Boolean(
          observation?.domains.some(
            (domain) =>
              domain.hostname === selectedHostname &&
              (domain.statusOnly ? domain.verified : observation.target),
          ),
        );
      if (!observation?.target) return false;
      return observation.domains.some(
        ({ hostname, statusOnly }) =>
          !statusOnly &&
          isHostname(hostname) &&
          supportsHostedSiteAddress(provider, zoneName, hostname),
      );
    },
    async prepare(tabId, attempt) {
      if (!isAttempt(attempt) || !attempt.hostname) return 'blocked';
      return runDashboardScript(tabId, origin, dashboard.attach, {
        origin,
        path: attempt.path,
        zoneName: attempt.zoneName,
        hostname: attempt.hostname,
      });
    },
    async review(
      { tabId, isCurrent },
      attempt,
      { action },
    ): Promise<HostedSiteBridgeReply> {
      if (!isAttempt(attempt) || (action !== 'inspect' && action !== 'focus'))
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
      const { siteId, zoneName, hostname } = attempt;
      if (action === 'focus') {
        await chrome.tabs.update(tabId, { active: true });
        return { ok: true, siteId, zoneName, hostname };
      }
      const captured = await inspect(tabId, attempt);
      if (!(await tabMatches())) return { ok: false, reason: 'wrong-tab' };
      if (!(await isCurrent())) return { ok: false, reason: 'expired' };
      return { ok: true, siteId, zoneName, hostname, dashboard: captured };
    },
  };
}
