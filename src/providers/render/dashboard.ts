import type {
  RenderBridgeCommand,
  RenderDashboard,
} from '../../bridge/browser-connection/render';

export async function inspectRenderDashboard({
  origin,
  path,
  zoneName,
  verify,
}: {
  origin: string;
  path: string;
  zoneName?: string;
  verify?: Extract<RenderBridgeCommand, { action: 'refresh' }>['expected'];
}): Promise<RenderDashboard | undefined> {
  // Chrome serializes this function into the provider tab's isolated world.
  if (location.origin !== origin || location.pathname !== path) return;
  const pageUrl = location.href;

  const section = document.querySelector('[data-id="custom-domains"]');
  if (!section) return;

  const visible = (node: Element) =>
    !node.closest('[hidden], [aria-hidden="true"], [inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const links = (root: Element) =>
    Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(
      (link) =>
        visible(link) &&
        link.protocol === 'https:' &&
        !link.username &&
        !link.password &&
        !link.port &&
        link.pathname === '/' &&
        !link.search &&
        !link.hash,
    );
  const hostname =
    /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  const renderTarget = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.onrender\.com$/;
  const targets = new Set(
    links(section).flatMap((link) =>
      renderTarget.test(link.hostname) &&
      [link.origin, link.href, link.hostname].includes(link.innerText.trim())
        ? [link.hostname]
        : [],
    ),
  );
  const [target] = targets;
  if (targets.size !== 1 || !target) return;

  const domains = new Map<string, { verified: boolean; row: Element }>();
  const statuses = ['verified', 'waiting for dns', 'verification error'];
  const columnLabel = (node: Element) => node.textContent?.trim().toLowerCase();
  const rows: {
    row: Element;
    name: Element | null;
    status: HTMLElement | null;
  }[] = [];
  for (const table of section.querySelectorAll('table')) {
    if (!visible(table)) continue;
    const tableHeaders = Array.from(
      table.querySelectorAll<HTMLTableCellElement>('thead th'),
    );
    const nameIndex = tableHeaders.findIndex(
      (cell) =>
        columnLabel(cell) === 'name' ||
        Array.from(cell.querySelectorAll('span')).some(
          (label) => columnLabel(label) === 'name',
        ),
    );
    const statusIndex = tableHeaders.findIndex(
      (cell) => columnLabel(cell) === 'verified status',
    );
    if (nameIndex < 0 || statusIndex < 0) continue;

    for (const row of table.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
      if (visible(row)) {
        rows.push({
          row,
          name: row.cells.item(nameIndex),
          status: row.cells.item(statusIndex),
        });
      }
    }
  }
  // Render switches to a stacked list when the settings panel is narrow.
  for (const row of section.querySelectorAll('ol > li')) {
    if (!visible(row)) continue;
    const label = Array.from(
      row.querySelectorAll<HTMLElement>(':scope > dl > div > dt'),
    ).find((label) => columnLabel(label) === 'verified status');
    const status = label?.nextElementSibling;
    if (status instanceof HTMLElement && status.tagName === 'DD') {
      rows.push({ row, name: row.firstElementChild, status });
    }
  }
  for (const row of rows) {
    if (!row.name || !row.status) continue;
    const statusLabels = [
      row.status,
      ...row.status.querySelectorAll('span, [role="status"]'),
    ].filter(visible);
    const observed = new Set(
      statusLabels
        .map((label) => label.textContent?.trim().toLowerCase())
        .filter(
          (status): status is string => !!status && statuses.includes(status),
        ),
    );
    if (observed.size !== 1) continue;
    const anchors = links(row.name);
    const [link] = anchors;
    if (!link || anchors.length !== 1) continue;
    const name = link.innerText.trim().toLowerCase();
    if (
      name !== link.hostname ||
      !hostname.test(name) ||
      name === 'onrender.com' ||
      name.endsWith('.onrender.com') ||
      name === 'render.com' ||
      name.endsWith('.render.com') ||
      (zoneName && name !== zoneName && !name.endsWith(`.${zoneName}`))
    )
      continue;
    if (domains.has(name)) return;
    domains.set(name, { verified: observed.has('verified'), row: row.row });
  }
  if (domains.size === 0 || domains.size > 100) return;

  let verificationRequested: true | undefined;
  if (verify) {
    const addresses = [
      verify.hostname,
      ...(verify.redirectFrom ? [verify.redirectFrom] : []),
    ];
    if (
      verify.target !== target ||
      addresses.some((host) => !domains.has(host))
    )
      return;
    const pending = addresses.flatMap((host) => {
      const domain = domains.get(host);
      return domain && !domain.verified ? [domain.row] : [];
    });
    const modal = Array.from(
      document.querySelectorAll(
        'dialog[open], [role="dialog"], [role="alertdialog"]',
      ),
    ).some(visible);
    if (!modal && pending.length) {
      const isVerify = (button: HTMLButtonElement) =>
        visible(button) &&
        !button.disabled &&
        button.getAttribute('aria-disabled') !== 'true' &&
        (button.getAttribute('aria-label') ?? button.innerText)
          .trim()
          .toLowerCase() === 'verify';
      const controls = pending.map((row) => {
        const buttons = Array.from(row.querySelectorAll('button')).filter(
          isVerify,
        );
        return buttons.length === 1 ? buttons[0] : undefined;
      });
      if (
        controls.every(
          (button): button is HTMLButtonElement => button !== undefined,
        )
      ) {
        let clicked = 0;
        for (const button of controls) {
          if (
            location.href !== pageUrl ||
            !section.contains(button) ||
            !isVerify(button)
          )
            break;
          button.click();
          clicked++;
        }
        if (clicked === controls.length) verificationRequested = true;
      }
    }
  }

  return {
    target,
    ...(verificationRequested && { verificationRequested }),
    domains: Array.from(domains, ([hostname, { verified }]) => ({
      hostname,
      verified,
    })),
  };
}

export async function prepareRenderDashboard({
  origin,
  path,
  hostname,
  hostnames,
}: {
  origin: string;
  path: string;
  hostname: string;
  hostnames: readonly string[];
}): Promise<'waiting' | 'prefilled'> {
  if (location.origin !== origin || location.pathname !== path)
    return 'waiting';
  const section = document.querySelector('[data-id="custom-domains"]');
  if (!section) return 'waiting';
  const visible = (node: Element) =>
    !node.closest('[hidden], [aria-hidden="true"], [inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  if (
    Array.from(
      section.querySelectorAll<HTMLAnchorElement>(
        'tbody tr a[href], ol > li a[href]',
      ),
    ).some(
      (link) =>
        visible(link) &&
        link.innerText.trim().toLowerCase() === link.hostname &&
        hostnames.includes(link.hostname),
    )
  )
    return 'waiting';
  const dialogs = Array.from(
    document.querySelectorAll(
      'dialog[open], [role="dialog"], [role="alertdialog"]',
    ),
  ).filter(visible);
  const dialog = dialogs.length === 1 ? dialogs[0] : undefined;
  const state = globalThis as typeof globalThis & {
    domainConnectorRenderDialogOpenedFor?: string;
    domainConnectorRenderPrefilled?: WeakSet<HTMLInputElement>;
  };
  if (dialogs.length === 0) {
    const selection = `${path}:${hostname}`;
    if (state.domainConnectorRenderDialogOpenedFor === selection)
      return 'prefilled';
    const openers = Array.from(
      section.querySelectorAll<HTMLButtonElement>('button'),
    ).filter((button) => {
      const label = button.innerText.trim().toLowerCase();
      const name = label.startsWith('+') ? label.slice(1).trimStart() : label;
      return (
        visible(button) &&
        !button.disabled &&
        button.getAttribute('aria-disabled') !== 'true' &&
        !button.form &&
        name === 'add custom domain'
      );
    });
    if (openers.length !== 1) return 'waiting';
    state.domainConnectorRenderDialogOpenedFor = selection;
    openers[0]?.click();
    return 'waiting';
  }
  if (
    !dialog ||
    !Array.from(dialog.querySelectorAll('h1,h2,h3,[role="heading"]')).some(
      (node) =>
        visible(node) && node.textContent?.trim() === 'Add Custom Domain',
    )
  )
    return 'waiting';
  const selectors = Array.from(
    dialog.querySelectorAll<HTMLInputElement>(
      'input[type="text"], input:not([type])',
    ),
  ).filter(
    (input) =>
      visible(input) &&
      !input.disabled &&
      !input.readOnly &&
      (input.placeholder === 'www.example.com' ||
        input.getAttribute('aria-label') === 'Domain name' ||
        Array.from(input.labels ?? []).some(
          (label) => label.textContent?.trim() === 'Domain name',
        )),
  );
  const [field] = selectors;
  if (!field || selectors.length !== 1) return 'waiting';
  if (field.value !== '') return 'prefilled';
  state.domainConnectorRenderPrefilled ??= new WeakSet();
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  if (!set || state.domainConnectorRenderPrefilled.has(field))
    return 'prefilled';
  state.domainConnectorRenderPrefilled.add(field);
  set.call(field, hostname);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return 'prefilled';
}
