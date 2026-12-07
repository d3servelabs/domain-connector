export const domainConnectMenuId = 'review-domain-connect-link';
export const domainConnectLinkPatterns = [
  'https://*/*v2/domainTemplates/providers/*/services/*/apply*',
];

const applyPath =
  /\/v2\/domainTemplates\/providers\/[A-Za-z\d._-]{1,63}\/services\/[A-Za-z\d._-]{1,63}\/apply\/?$/;
const domainLabel = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
const addressLabel = /^(?:_[a-z\d-]{1,62}|[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)$/i;
const reviewIdPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;

export const domainConnectReviewLifetimeMs = 5 * 60 * 1000;
export type DomainConnectReview = { link: string; expiresAt: number };

export function parseDomainConnectLink(link: string) {
  if (!URL.canParse(link)) return;
  const url = new URL(link);
  const [domain, duplicate] = url.searchParams.getAll('domain');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    !applyPath.test(url.pathname) ||
    duplicate !== undefined ||
    !domain
  )
    return;
  const hostname = normalizeDomain(domain);
  if (!hostname) return;
  const [host, duplicateHost] = url.searchParams.getAll('host');
  const address =
    host && duplicateHost === undefined
      ? normalizeDomain(`${host.replace(/\.$/, '')}.${hostname}`, addressLabel)
      : undefined;

  // Signatures may cover the original query bytes, including order and escapes.
  return {
    href: link,
    origin: url.origin,
    domain: hostname,
    hasCallback: Boolean(url.searchParams.get('redirect_uri')),
    ...(address && { address }),
  };
}

function normalizeDomain(domain: string, labelPattern = domainLabel) {
  // Let the browser encode internationalized labels. Exclude ASCII URL syntax.
  if (!/^(?:[a-z\d._-]|\P{ASCII})+$/iu.test(domain)) return;
  const input = `https://${domain}`;
  if (!URL.canParse(input)) return;
  const hostname = new URL(input).hostname.replace(/\.$/, '');
  if (
    hostname.length <= 253 &&
    !/^\d+(?:\.\d+)+$/.test(hostname) &&
    hostname.split('.').every((label) => labelPattern.test(label))
  )
    return hostname;
}

export function domainConnectReviewKey(id: string) {
  if (reviewIdPattern.test(id)) return `domain-connect-review:${id}`;
}
