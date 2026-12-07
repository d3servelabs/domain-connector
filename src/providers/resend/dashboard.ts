import type {
  ResendBrowserState,
  ResendDashboardRecords,
  ResendRecordRow,
} from '../../bridge/browser-extension-bridge';

export async function runResendDashboard(
  operation: 'inspect' | 'refresh',
  {
    domainId,
    origin,
    guided,
    hostname: selectedHostname,
    expected,
  }: {
    domainId: string;
    origin: string;
    guided?: true;
    hostname?: string;
    expected?: ResendDashboardRecords;
  },
): Promise<ResendBrowserState> {
  // Chrome serializes this function into the active tab. It has no runtime imports.
  const domainPaths = [`/domains/${domainId}`, `/domains/add/${domainId}`];
  if (location.origin !== origin || !domainPaths.includes(location.pathname))
    return { kind: 'unavailable' };

  const text = (node?: Element | null) =>
    (node instanceof HTMLElement
      ? node.innerText.trim()
      : node?.textContent?.trim()) ?? '';
  const visible = (node: Element) =>
    !node.closest('[hidden], [aria-hidden="true"], [inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const page = document.querySelector('main') ?? document.body;
  const domainName =
    /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  const headings = Array.from(
    page.querySelectorAll('h1, h2, [role="heading"]'),
  ).filter(visible);
  if (
    [
      ...headings,
      ...document.querySelectorAll(
        ':is(dialog[open], [role="dialog"], [role="alertdialog"]) :is(h1,h2,[role="heading"])',
      ),
    ].some(
      (node) =>
        visible(node) &&
        /^(claim|release|transfer) (a |this |your )?domain/i.test(text(node)),
    )
  )
    return { kind: 'unavailable' };

  const domainFields = Array.from(
    page.querySelectorAll<HTMLInputElement>('input[readonly], input[disabled]'),
  ).filter(visible);
  const hostnames = new Set(
    [...headings.map(text), ...domainFields.map(({ value }) => value.trim())]
      .map((value) => value.toLowerCase())
      .filter((value) => domainName.test(value)),
  );
  if (hostnames.size === 0 && (guided || document.readyState !== 'complete'))
    return { kind: 'pending' };
  if (hostnames.size !== 1) return { kind: 'unavailable' };
  const [hostname] = hostnames;
  if (!hostname || (selectedHostname && hostname !== selectedHostname))
    return { kind: 'unavailable' };

  function unavailableRecords(): ResendBrowserState {
    if (!selectedHostname) return { kind: 'unavailable' };
    // The domain heading can render before its records. Give the exact saved
    // domain a short window to load before handing off to the DNS dashboard's recovery UI.
    const state = globalThis as typeof globalThis & {
      domainConnectorResendRecordsWait?: { key: string; since: number };
    };
    const key = `${location.pathname}:${hostname}`;
    const now = Date.now();
    if (state.domainConnectorResendRecordsWait?.key !== key)
      state.domainConnectorResendRecordsWait = { key, since: now };
    if (
      document.readyState !== 'complete' ||
      now - state.domainConnectorResendRecordsWait.since < 1500
    )
      return { kind: 'pending' };
    return { kind: 'unavailable', hostname };
  }

  const tables = Array.from(page.querySelectorAll('table')).filter(visible);
  const otherCapabilities = new Set([
    'enable receiving',
    'receiving',
    'dmarc (recommended)',
    'tracking',
  ]);
  const sectionTitles = new Set([
    'domain verification',
    'enable sending',
    'sending',
    'dkim and spf',
    ...otherCapabilities,
  ]);
  const sections = Array.from(
    page.querySelectorAll(
      'h2, h3, h4, [role="heading"], label, legend, p, span, div',
    ),
  ).flatMap((node) => {
    const title = node.textContent?.trim().toLowerCase();
    return title && sectionTitles.has(title) && visible(node)
      ? [{ node, title }]
      : [];
  });
  const requestedRecords: ResendRecordRow[] = [];
  const recordStatuses: string[] = [];
  let dkimFound = false;

  const cellValue = (cell?: HTMLTableCellElement) => {
    if (!cell) return '';
    for (const node of [
      cell,
      ...cell.querySelectorAll(
        '[role="button"][aria-label], button[aria-label], [data-clipboard-text], [title], [aria-describedby]',
      ),
    ]) {
      const label = node.getAttribute('aria-label');
      if (label?.startsWith('Copy ') && label !== 'Copy to clipboard') {
        return label.slice('Copy '.length).trim();
      }
      const describedBy = node.getAttribute('aria-describedby');
      const candidate =
        node.getAttribute('data-clipboard-text') ||
        (describedBy ? text(document.getElementById(describedBy)) : '') ||
        node.getAttribute('title');
      if (candidate && /^(p=|"?v=spf1 |[a-z\d_]+[.-])/i.test(candidate))
        return candidate.trim();
    }
    return text(cell);
  };

  for (const table of tables) {
    const section = sections.findLast(
      ({ node }) =>
        node.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    if (section && otherCapabilities.has(section.title)) continue;
    const headers = Array.from(table.querySelectorAll('th')).map((node) =>
      text(node).toLowerCase(),
    );
    const typeIndex = headers.indexOf('type');
    const nameIndex = headers.findIndex((header) =>
      ['name', 'host', 'hostname'].includes(header),
    );
    const valueIndex = headers.findIndex((header) =>
      ['content', 'value', 'data'].includes(header),
    );
    if ([typeIndex, nameIndex, valueIndex].includes(-1)) continue;
    for (const row of table.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
      if (!visible(row)) continue;
      const type = text(row.cells[typeIndex]);
      if (type !== 'CNAME' && type !== 'MX' && type !== 'TXT') continue;
      const name = cellValue(row.cells[nameIndex]).toLowerCase();
      if (
        name === '@' ||
        name === hostname ||
        name === `${hostname}.` ||
        name.split('.')[0] === '_dmarc'
      )
        continue;
      const value = cellValue(row.cells[valueIndex]);
      if (type === 'CNAME' && /\.resend-dns\.com\.?$/i.test(value)) continue;
      // A claim or instructions for a capability other than sending must not
      // look like a complete sending setup. Validate the full record set in the DNS dashboard.
      dkimFound ||= type === 'TXT' && /^resend\._domainkey(?:\.|$)/.test(name);
      requestedRecords.push({
        type,
        name,
        value,
        priority: text(row.cells[headers.indexOf('priority')]) || undefined,
      });
      recordStatuses.push(
        text(row.cells[headers.indexOf('status')]).toLowerCase(),
      );
    }
  }

  if (!dkimFound) {
    const tabs = Array.from(
      page.querySelectorAll<HTMLElement>('button, a, [role="tab"]'),
    ).filter(
      (node) =>
        visible(node) &&
        text(node) === 'Records' &&
        node.getAttribute('aria-selected') !== 'true' &&
        node.getAttribute('aria-current') !== 'page',
    );
    const [tab] = tabs;
    if (tabs.length === 1 && tab) {
      if (
        tab instanceof HTMLAnchorElement &&
        (tab.origin !== origin || !domainPaths.includes(tab.pathname))
      )
        return unavailableRecords();
      tab.click();
      return { kind: 'pending' };
    }
    if (!selectedHostname && guided && tabs.length === 0)
      return { kind: 'pending' };
    return unavailableRecords();
  }

  if (
    (selectedHostname &&
      (requestedRecords.length < 3 || requestedRecords.length > 4)) ||
    requestedRecords.some(
      ({ name, value }) => !name || !value || /…|\.{2,}/.test(name + value),
    )
  )
    return unavailableRecords();

  const verified =
    recordStatuses.length >= 3 &&
    recordStatuses.every((status) => status === 'verified');
  if (verified)
    return { kind: 'verified', hostname, records: requestedRecords };

  let verificationRequested = false;
  if (
    operation === 'refresh' &&
    expected?.hostname === hostname &&
    expected.records.length === requestedRecords.length &&
    expected.records.every((record, index) => {
      const current = requestedRecords[index];
      return (
        current &&
        record.name === current.name &&
        record.type === current.type &&
        record.value === current.value &&
        (record.priority ?? '') === (current.priority ?? '')
      );
    })
  ) {
    const buttons = Array.from(
      page.querySelectorAll<HTMLButtonElement>('button'),
    ).filter(
      (button) =>
        visible(button) &&
        !button.disabled &&
        button.getAttribute('aria-disabled') !== 'true' &&
        /^(verify dns records|i['’]ve added the records)$/i.test(text(button)),
    );
    const [verify] = buttons;
    if (verify && buttons.length === 1) {
      verify.click();
      verificationRequested = true;
    }
  }

  return {
    kind: 'records',
    hostname,
    records: requestedRecords,
    ...(operation === 'refresh' && { verificationRequested }),
  };
}

export async function prepareResendDashboard({
  origin,
  path,
  hostname,
  savedDomainPath,
}: {
  origin: string;
  path: string;
  hostname: string;
  savedDomainPath: string;
}): Promise<string | undefined> {
  if (location.origin !== origin || location.pathname !== path) return;
  const visible = (node: Element) =>
    !node.closest('[hidden], [aria-hidden="true"], [inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const main = document.querySelector('main');
  const dialogs = Array.from(
    document.querySelectorAll(
      'dialog[open], [role="dialog"], [role="alertdialog"]',
    ),
  ).filter(visible);
  if (dialogs.length > 1) return;
  const addDomain = (label?: string | null) => {
    const text = label?.trim().toLowerCase();
    return text === 'add domain' || text === 'add a domain';
  };
  const page = dialogs[0] ?? (path === '/domains/add' ? main : null);
  if (
    page &&
    Array.from(page.querySelectorAll('h1,h2,h3,[role="heading"]')).some(
      (heading) => visible(heading) && addDomain(heading.textContent),
    ) &&
    Array.from(page.querySelectorAll('button')).some(
      (button) => visible(button) && addDomain(button.innerText),
    )
  ) {
    const fields = Array.from(
      page.querySelectorAll<HTMLInputElement>(
        'input[type="text"], input[type="url"], input:not([type])',
      ),
    ).filter(
      (input) =>
        visible(input) &&
        !input.disabled &&
        !input.readOnly &&
        (input.placeholder === 'example.com' ||
          [
            input.getAttribute('aria-label'),
            ...Array.from(input.labels ?? [], (label) => label.textContent),
          ].some((label) => {
            const text = label?.trim().toLowerCase();
            return text === 'domain' || text === 'domain name';
          })),
    );
    const [field] = fields;
    if (!field || fields.length !== 1 || field.value !== '') return;
    const state = globalThis as typeof globalThis & {
      domainConnectorResendPrefilled?: WeakSet<HTMLInputElement>;
    };
    state.domainConnectorResendPrefilled ??= new WeakSet();
    const prefilled = state.domainConnectorResendPrefilled;
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    if (!set || prefilled.has(field)) return;
    prefilled.add(field);
    set.call(field, hostname);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (dialogs.length || path !== '/domains' || !main) return;

  const route = new RegExp(savedDomainPath);
  const matches = Array.from(
    main.querySelectorAll<HTMLAnchorElement>('a[href]'),
  ).filter(
    (link) =>
      visible(link) &&
      link.innerText.trim().toLowerCase() === hostname &&
      link.origin === origin &&
      route.test(link.pathname),
  );
  if (matches.length === 1) return matches[0]?.href;
}
