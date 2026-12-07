import type { HostedSiteProvider } from '../bridge/browser-connection-providers';
import { attachCloudflarePagesDomain } from './cloudflare-pages/attach';
import { inspectCloudflarePagesDashboard } from './cloudflare-pages/dashboard';
import {
  attachGitHubPagesDomain,
  getGitHubPagesSettingsPath,
} from './github-pages/attach';
import { inspectGitHubPagesDashboard } from './github-pages/dashboard';
import {
  attachGitLabPagesDomain,
  getGitLabPagesDomainPath,
  getGitLabPagesSettingsPath,
} from './gitlab-pages/attach';
import { inspectGitLabPagesDashboard } from './gitlab-pages/dashboard';
import { hostedSiteAdapter } from './hosted-site';
import { attachNetlifyDomain } from './netlify/attach';
import { inspectNetlifyDashboard } from './netlify/dashboard';

type DashboardRoute = {
  pattern: RegExp;
  inspect: Parameters<typeof hostedSiteAdapter>[2]['inspect'];
  attach: Parameters<typeof hostedSiteAdapter>[2]['attach'];
  projectSettingsPath?: Parameters<
    typeof hostedSiteAdapter
  >[2]['projectSettingsPath'];
  domainSettingsPath?: Parameters<
    typeof hostedSiteAdapter
  >[2]['domainSettingsPath'];
  overview?: { pattern: RegExp; suffix: string };
};

// Each route binds the selected project, including its scoped setup pages.
const dashboards: Record<HostedSiteProvider, DashboardRoute> = {
  netlify: {
    pattern: /^\/projects\/([\w-]+)\/domain-management(?:\/setup)?\/?$/,
    overview: {
      pattern: /^(\/projects\/[\w-]+)\/overview\/?$/,
      suffix: '/domain-management',
    },
    inspect: inspectNetlifyDashboard,
    attach: attachNetlifyDomain,
  },
  'github-pages': {
    pattern: /^\/([\w.-]+\/[\w.-]+)\/settings\/pages\/?$/,
    overview: {
      pattern: /^(\/[\w.-]+\/[\w.-]+\/settings)\/?$/,
      suffix: '/pages',
    },
    inspect: inspectGitHubPagesDashboard,
    attach: attachGitHubPagesDomain,
    projectSettingsPath: getGitHubPagesSettingsPath,
  },
  'cloudflare-pages': {
    pattern: /^\/([a-f0-9]{32})\/pages\/view\/([\w-]+)\/domains\/?$/,
    overview: {
      pattern: /^(\/[a-f0-9]{32}\/pages\/view\/[\w-]+)(?:\/deployments)?\/?$/,
      suffix: '/domains',
    },
    inspect: inspectCloudflarePagesDashboard,
    attach: attachCloudflarePagesDomain,
  },
  'gitlab-pages': {
    pattern:
      /^\/((?:[\w.-]+\/)+[\w.-]+)\/pages\/domains\/(?:new|[a-z\d-]+(?:\.[a-z\d-]+)+)\/?$/,
    inspect: inspectGitLabPagesDashboard,
    attach: attachGitLabPagesDomain,
    projectSettingsPath: getGitLabPagesSettingsPath,
    domainSettingsPath: getGitLabPagesDomainPath,
  },
};

export function hostedWebsite(provider: HostedSiteProvider, origin: string) {
  const {
    pattern,
    inspect,
    attach,
    overview,
    projectSettingsPath,
    domainSettingsPath,
  } = dashboards[provider];
  return hostedSiteAdapter(provider, origin, {
    siteId(path) {
      return pattern.exec(path)?.slice(1).join('/');
    },
    settingsPath(path) {
      if (!overview) return;
      const project = overview.pattern.exec(path)?.[1];
      if (project) return project + overview.suffix;
    },
    inspect,
    attach,
    projectSettingsPath,
    domainSettingsPath,
  });
}
