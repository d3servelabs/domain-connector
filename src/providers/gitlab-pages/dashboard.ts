import type { HostedSiteDashboard } from '../../bridge/browser-connection/hosted-site';

export async function inspectGitLabPagesDashboard({
  origin,
  path,
  zoneName,
}: {
  origin: string;
  path: string;
  zoneName?: string;
}): Promise<HostedSiteDashboard | undefined> {
  // Chrome serializes this function into the provider tab's isolated world.
  if (
    window.top !== window ||
    location.origin !== origin ||
    location.pathname !== path
  )
    return;

  const hostname = /\/pages\/domains\/([a-z0-9.-]+)\/?$/.exec(path)?.[1];
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (
    !hostname ||
    hostname.length > 253 ||
    !hostname.includes('.') ||
    !hostname.split('.').every((part) => label.test(part)) ||
    (zoneName && hostname !== zoneName && !hostname.endsWith(`.${zoneName}`))
  )
    return;

  const visible = (node: Element) =>
    !node.closest('[hidden], [aria-hidden="true"], [inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const forms = Array.from(
    document.querySelectorAll<HTMLFormElement>('form.fieldset-form[action]'),
  ).filter((form) => {
    const action = new URL(form.action);
    return (
      visible(form) &&
      action.origin === origin &&
      action.pathname === path.replace(/\/$/, '') &&
      !action.search &&
      !action.hash
    );
  });
  const [form] = forms;
  if (!form || forms.length !== 1) return;

  const savedDomain = Array.from(
    form.querySelectorAll<HTMLAnchorElement>('a[href]'),
  ).some(
    (link) =>
      visible(link) &&
      (link.protocol === 'https:' || link.protocol === 'http:') &&
      link.hostname === hostname &&
      [link.origin, link.href].includes(link.innerText.trim()) &&
      !link.username &&
      !link.password &&
      !link.port &&
      link.pathname === '/' &&
      !link.search &&
      !link.hash,
  );
  if (!savedDomain) return;

  const readonlyField = (id: string) => {
    const fields = Array.from(
      form.querySelectorAll<HTMLInputElement>(`input[id="${id}"][readonly]`),
    ).filter(visible);
    return fields.length === 1 ? fields[0] : undefined;
  };
  const dns = readonlyField('domain_dns');
  const verificationField = readonlyField('domain_verification');
  if (!dns || !verificationField) return;

  const [owner, type, content, ...extra] = dns.value.trim().split(/\s+/);
  const target = content?.toLowerCase().replace(/\.$/, '');
  if (
    owner !== hostname ||
    type !== 'ALIAS' ||
    !target?.endsWith('.gitlab.io') ||
    !label.test(target.slice(0, -'.gitlab.io'.length)) ||
    extra.length
  )
    return;

  const [txtOwner, txtType, value, ...other] = verificationField.value
    .trim()
    .split(/\s+/);
  const verification = /^gitlab-pages-verification-code=([a-f0-9]{32})$/.exec(
    value ?? '',
  )?.[1];
  if (
    txtOwner !== `_gitlab-pages-verification-code.${hostname}` ||
    txtType !== 'TXT' ||
    !verification ||
    other.length
  )
    return;

  const statusGroup = verificationField.closest('.form-group');
  const statuses = Array.from(
    statusGroup?.querySelectorAll<HTMLElement>('.gl-badge') ?? [],
  )
    .filter(visible)
    .map((badge) => badge.innerText.trim());

  return {
    target,
    domains: [
      {
        hostname,
        verified: statuses.length === 1 && statuses[0] === 'Verified',
        verification,
      },
    ],
  };
}
