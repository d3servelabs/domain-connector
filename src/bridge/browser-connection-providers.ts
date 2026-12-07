const hostedSiteProviders = {
  netlify: {
    name: 'Netlify',
    origin: 'https://app.netlify.com',
    dashboardPath: '/',
    reviewPath: '/domains/connect/netlify',
    subdomainOnly: false,
  },
  'github-pages': {
    name: 'GitHub Pages',
    origin: 'https://github.com',
    dashboardPath: '/dashboard',
    reviewPath: '/domains/connect/github-pages',
    subdomainOnly: false,
  },
  'cloudflare-pages': {
    name: 'Cloudflare Pages',
    origin: 'https://dash.cloudflare.com',
    dashboardPath: '/?to=/:account/workers-and-pages',
    reviewPath: '/domains/connect/cloudflare-pages',
    subdomainOnly: true,
  },
  'gitlab-pages': {
    name: 'GitLab Pages',
    origin: 'https://gitlab.com',
    dashboardPath: '/dashboard/projects',
    reviewPath: '/domains/connect/gitlab-pages',
    subdomainOnly: false,
  },
} as const;

export type HostedSiteProvider = keyof typeof hostedSiteProviders;

export function getNetlifyPairedHostname(zoneName: string, hostname: string) {
  const www = `www.${zoneName}`;
  if (hostname === zoneName && www.length <= 253) return www;
}

export function supportsHostedSiteAddress(
  provider: HostedSiteProvider,
  zoneName: string,
  hostname: string,
): boolean {
  if (hostname === zoneName)
    return (
      !hostedSiteProviders[provider].subdomainOnly &&
      (provider !== 'netlify' ||
        Boolean(getNetlifyPairedHostname(zoneName, hostname)))
    );
  return (
    hostname.endsWith(`.${zoneName}`) &&
    // Netlify pairs the root and www automatically.
    !(provider === 'netlify' && hostname === `www.${zoneName}`)
  );
}

export const browserConnectionProviders = {
  vercel: {
    name: 'Vercel',
    origin: 'https://vercel.com',
    dashboardPath: '/dashboard',
    reviewPath: '/domains/connect/vercel',
  },
  resend: {
    name: 'Resend',
    origin: 'https://resend.com',
    dashboardPath: '/domains',
    reviewPath: '/domains/connect/resend',
  },
  render: {
    name: 'Render',
    origin: 'https://dashboard.render.com',
    dashboardPath: '/',
    reviewPath: '/domains/connect/render',
  },
  ...hostedSiteProviders,
} as const;

export type BrowserConnectionProvider = keyof typeof browserConnectionProviders;

export const browserConnectionProvidersList = Object.keys(
  browserConnectionProviders,
) as BrowserConnectionProvider[];
const providerIds: ReadonlySet<string> = new Set(
  browserConnectionProvidersList,
);

export function isBrowserConnectionProvider(
  value: unknown,
): value is BrowserConnectionProvider {
  return typeof value === 'string' && providerIds.has(value);
}
