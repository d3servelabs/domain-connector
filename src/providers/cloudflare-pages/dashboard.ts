import type { HostedSiteDashboard } from '../../bridge/browser-connection/hosted-site';

export async function inspectCloudflarePagesDashboard({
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

  const visible = (node: Element) =>
    !node.closest('[hidden], [aria-hidden="true"], [inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const text = (node: HTMLElement) =>
    node.innerText.trim().replace(/\s+/g, ' ');
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  const isDomain = (value: string) =>
    value.length <= 253 &&
    value.includes('.') &&
    value.split('.').every((part) => label.test(part)) &&
    value !== 'pages.dev' &&
    !value.endsWith('.pages.dev') &&
    (!zoneName || value.endsWith(`.${zoneName}`));
  const isPagesTarget = (value?: string): value is string =>
    !!value &&
    value.endsWith('.pages.dev') &&
    label.test(value.slice(0, -'.pages.dev'.length));
  const main =
    document.querySelector<HTMLElement>('main, [role="main"]') ?? document.body;
  const hasText = (scope: ParentNode, selector: string, value: string) =>
    Array.from(scope.querySelectorAll<HTMLElement>(selector)).some(
      (node) => visible(node) && text(node) === value,
    );
  const headingSelector = 'h1, h2, h3, [role="heading"]';

  function readCname(scope: ParentNode, hostname: string) {
    if (
      !hasText(scope, 'p', 'Add the following CNAME record:') ||
      !hasText(scope, 'button, [role="button"]', 'Check DNS records')
    )
      return;

    // The dashboard renders the copyable value beside the label, with no input.
    const fieldValue = (name: string) => {
      const values: string[] = [];
      for (const caption of scope.querySelectorAll<HTMLParagraphElement>('p')) {
        if (!visible(caption) || text(caption) !== name) continue;
        const field = caption.nextElementSibling;
        if (!field) continue;
        const copyButton = field.querySelector(
          ':scope > button[aria-label="Copy to clipboard"]',
        );
        if (!copyButton || !visible(copyButton)) continue;
        const displayed = Array.from(
          field.querySelectorAll<HTMLElement>(':scope > span:not([aria-live])'),
        ).filter(visible);
        if (displayed.length === 1 && displayed[0]) {
          values.push(text(displayed[0]));
        }
      }
      return values.length === 1
        ? values[0]?.trim().toLowerCase().replace(/\.$/, '')
        : undefined;
    };
    const owner = fieldValue('Name');
    const target = fieldValue('Target');
    if (!owner || !isPagesTarget(target)) return;
    const matchesHostname =
      owner === hostname ||
      (zoneName
        ? owner === hostname.slice(0, -(zoneName.length + 1))
        : hostname.startsWith(`${owner}.`));
    if (matchesHostname) return target;
  }

  function inspectSavedDomains(): HostedSiteDashboard | undefined {
    if (!hasText(main, headingSelector, 'Custom domains')) return;
    const tables = Array.from(main.querySelectorAll('table'))
      .filter(visible)
      .flatMap((table) => {
        const headers = Array.from(
          table.querySelectorAll<HTMLTableCellElement>('thead th'),
          (header) => (visible(header) ? text(header) : ''),
        );
        const domain = headers.indexOf('Domain');
        const status = headers.indexOf('Status');
        const actions = headers.indexOf('Actions');
        if (domain < 0 || status < 0 || actions < 0) return [];
        return [{ table, domain, status, actions }];
      });
    const [columns] = tables;
    if (!columns || tables.length !== 1) return;

    const seen = new Set<string>();
    const domains: HostedSiteDashboard['domains'] = [];
    let target: string | undefined;
    for (const row of columns.table.querySelectorAll<HTMLTableRowElement>(
      'tbody tr',
    )) {
      const domain = row.cells[columns.domain];
      if (!domain || !visible(domain)) continue;
      const hostname = text(domain).toLowerCase();
      if (!isDomain(hostname)) continue;
      if (seen.has(hostname)) return;
      seen.add(hostname);

      const status = row.cells[columns.status];
      const actions = row.cells[columns.actions];
      if (
        status &&
        actions &&
        visible(status) &&
        text(status) === 'Active' &&
        [actions, ...actions.querySelectorAll<HTMLElement>('span')].some(
          (element) => visible(element) && text(element) === 'SSL enabled',
        )
      ) {
        domains.push({ hostname, verified: true, statusOnly: true });
        continue;
      }

      // The saved-domain instructions expand in the row after the hostname.
      const details = row.nextElementSibling;
      if (
        !(details instanceof HTMLTableRowElement) ||
        !visible(details) ||
        details.cells.length !== 1 ||
        !Array.from(details.querySelectorAll<HTMLParagraphElement>('p')).some(
          (line) =>
            visible(line) &&
            text(line).startsWith(
              `${hostname} will become automatically enabled `,
            ),
        )
      )
        continue;
      const destination = readCname(details, hostname);
      if (!destination) continue;
      if (target && target !== destination) return;
      target = destination;
      domains.push({ hostname, verified: false });
    }

    if (domains.length && domains.length <= 100)
      return target ? { target, domains } : { domains };
  }

  if (!hasText(main, headingSelector, 'CNAME setup'))
    return inspectSavedDomains();

  const hostnames = Array.from(main.querySelectorAll('p'))
    .filter(visible)
    .flatMap((description) => {
      const match =
        /^Add a CNAME record at your DNS provider to point ([a-z0-9.-]+) to your project['’]s site on Cloudflare\.$/.exec(
          text(description),
        );
      return match?.[1] && isDomain(match[1]) ? [match[1]] : [];
    });
  const [hostname] = hostnames;
  if (hostnames.length !== 1 || !hostname) return;

  const target = readCname(main, hostname);
  if (target) return { target, domains: [{ hostname, verified: false }] };
}
