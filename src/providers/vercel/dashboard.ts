import type {
  VercelDashboardState,
  VercelHostname,
  VercelRecord,
} from '../../bridge/browser-extension-bridge';

type VercelDashboardTarget = VercelHostname & {
  waitingForAttachment?: boolean;
  origin: string;
  team: string;
  project: string;
};

type VercelDashboardOperation = 'inspect' | 'attach' | 'refresh';

export async function runVercelDashboard(
  operation: VercelDashboardOperation,
  target: VercelDashboardTarget,
): Promise<VercelDashboardState> {
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
  const hostnamePattern = new RegExp(`^${label}(?:\\.${label})+$`);
  const slugPattern = /^[a-z0-9][a-z0-9._-]{0,99}$/;
  const { hostname, zoneName: zone, redirectFrom } = target;
  const www = `www.${zone}`;
  const isApex = hostname === zone;
  const paired = redirectFrom !== undefined;
  if (
    !hostnamePattern.test(hostname) ||
    !hostnamePattern.test(zone) ||
    hostname.length > 253 ||
    (!isApex && hostname.slice(hostname.indexOf('.') + 1) !== zone) ||
    (paired &&
      (redirectFrom.length > 253 ||
        (isApex
          ? redirectFrom !== www
          : hostname !== www || redirectFrom !== zone))) ||
    !slugPattern.test(target.team) ||
    !slugPattern.test(target.project)
  ) {
    return {
      kind: 'unsupported',
      detail: 'The approved project or website address is invalid.',
    };
  }

  const attachment = paired ? zone : hostname;
  const domainsPath = `/${target.team}/${target.project}/settings/domains`;
  const addPaths = [domainsPath, `${domainsPath}/add`, `${domainsPath}/new`];
  const addDialogQuery = '?show-add-domain-modal=true';
  const visible = (node: Element) =>
    !node.closest('[hidden],[aria-hidden="true"],[inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ');
  const rendered = (node: Element) =>
    normalize(
      node instanceof HTMLElement ? node.innerText : (node.textContent ?? ''),
    );
  const find = (scope: ParentNode, selector: string) =>
    Array.from(scope.querySelectorAll(selector)).filter(visible);
  const innermost = (elements: Element[]) =>
    elements.filter(
      (element) =>
        !elements.some((other) => other !== element && element.contains(other)),
    );
  const words = (scope: ParentNode, ...names: string[]) =>
    innermost(
      find(scope, 'h1,h2,h3,h4,p,a,span,strong,div,legend,label').filter(
        (node) => names.includes(rendered(node)),
      ),
    );
  const hasHeading = (scope: ParentNode, ...names: string[]) =>
    find(scope, 'h1,h2,h3,h4,legend,[role="heading"]').some((node) =>
      names.includes(rendered(node)),
    );
  const controls = (scope: ParentNode, ...names: string[]) =>
    find(scope, 'button,[role="button"],[role="tab"],a[href]').filter(
      (node): node is HTMLElement =>
        node instanceof HTMLElement &&
        (names.includes(normalize(node.getAttribute('aria-label') ?? '')) ||
          names.includes(rendered(node))),
    );
  const enabled = (control: HTMLElement) =>
    !control.matches(':disabled,[aria-disabled="true"]');
  const unsupported = (detail: string): VercelDashboardState => ({
    kind: 'unsupported',
    detail,
  });
  const working = (detail: string): VercelDashboardState => ({
    kind: 'working',
    detail,
  });
  // Vercel verifies the DNS binding before it starts issuing the certificate.
  const configuredNames = ['Valid Configuration', 'Configured Correctly'];
  const validNames = [...configuredNames, 'Generating SSL Certificate'];
  const pendingNames = [
    'Invalid Configuration',
    'Verification Needed',
    'Pending Verification',
    'DNS Change Recommended',
  ];
  const hostnameStatusLabels = (host: string, names: string[]) =>
    names.map((name) => `${name} for ${host}`);
  const statuses = (scope: Element, host: string, names: string[]) =>
    innermost([
      ...new Set([
        ...words(scope, ...names),
        ...controls(scope, ...hostnameStatusLabels(host, names)),
      ]),
    ]);
  const refreshNames = (host: string) => [
    'Refresh',
    'Refresh Status',
    `Refresh status for ${host}`,
  ];
  const challengeNames = [
    'Vercel Security Checkpoint',
    'Verify you are human',
    "We're verifying your browser",
    'Checking your browser',
  ];

  function locationProblem(): VercelDashboardState | undefined {
    if (window.top !== window || location.origin !== target.origin) {
      return unsupported(
        'Return to the approved Vercel project in the original tab.',
      );
    }
    if (
      challengeNames.includes(normalize(document.title)) ||
      hasHeading(document, ...challengeNames)
    ) {
      return {
        kind: 'challenge',
        detail: 'Complete the security check in the Vercel tab, then resume.',
      };
    }
    if (/^\/(?:login|signup|auth)(?:\/|$)/.test(location.pathname)) {
      return {
        kind: 'sign-in',
        detail: 'Sign in to Vercel and return to the project Domains page.',
      };
    }
    if (
      !addPaths.includes(location.pathname.replace(/\/$/, '')) ||
      (location.search !== '' &&
        (location.pathname !== domainsPath ||
          location.search !== addDialogQuery)) ||
      location.hash
    ) {
      return unsupported(
        'The Vercel tab is outside the approved project Domains page.',
      );
    }
    return undefined;
  }

  function dashboardRoot(): Element | undefined {
    const roots = innermost(
      Array.from(document.querySelectorAll('main,[role="main"]')).filter(
        (root) =>
          root.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          }),
      ),
    );
    return roots.length === 1 ? roots[0] : undefined;
  }

  function redirectsTo(scope: Element, destination: string) {
    return (
      words(
        scope,
        `Redirects to ${destination}`,
        `Redirect to ${destination}`,
        `Redirecting to ${destination}`,
        ...[301, 302, 307, 308].flatMap((status) => [
          `${status} ${destination}`,
          `${status} Redirect to ${destination}`,
          `Redirect to ${destination} ${status}`,
        ]),
      ).length === 1
    );
  }

  function domainCards(
    root: Element,
    host: string,
    destination?: string,
  ): Element[] {
    const scopes = new Set<Element>();
    for (const title of words(root, host)) {
      let candidate = title.parentElement;
      let scope: Element | undefined;
      while (candidate && candidate !== root) {
        const domainStatuses = statuses(candidate, host, [
          ...validNames,
          ...pendingNames,
        ]);
        const actions = controls(candidate, 'Edit', ...refreshNames(host));
        const otherHostname = find(candidate, 'a,h2,h3,h4,p,strong,span').some(
          (node) => {
            const text = rendered(node).toLowerCase();
            return (
              text !== host &&
              text !== destination &&
              /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(text) &&
              !node.closest('table,[role="table"]')
            );
          },
        );
        if (otherHostname || domainStatuses.length > 1) break;
        if (
          domainStatuses.length === 1 &&
          actions.length > 0 &&
          (words(candidate, 'Production', 'Preview', 'Development').length ===
            1 ||
            (destination !== undefined && redirectsTo(candidate, destination)))
        ) {
          scope = candidate;
          if (find(candidate, 'table,[role="table"]').length > 0) break;
        }
        candidate = candidate.parentElement;
      }
      if (scope) scopes.add(scope);
    }
    return innermost([...scopes]);
  }

  function parseRecords(
    scope: Element,
    host: string,
  ): VercelRecord[] | undefined {
    const tableRows = find(scope, 'table,[role="table"]').map((table) => {
      const rows = find(table, 'tr,[role="row"]');
      return rows.map((row) =>
        Array.from(
          row.querySelectorAll('th,td,[role="columnheader"],[role="cell"]'),
        ).map(rendered),
      );
    });
    const candidates = tableRows.filter(
      (rows) => rows[0]?.join('|').toLowerCase() === 'type|name|value',
    );
    if (candidates.length === 0) return undefined;
    if (candidates.length !== 1)
      throw new Error(
        'Several DNS instructions are visible for this hostname.',
      );
    const records: VercelRecord[] = [];
    const owner = host === zone ? '@' : host.slice(0, -(zone.length + 1));
    for (const [type, nameText, valueText] of candidates[0]?.slice(1) ?? []) {
      const name = nameText?.toLowerCase().replace(/\.$/, '');
      if (
        host === zone &&
        type === 'A' &&
        (name === '@' || name === zone) &&
        valueText &&
        /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(valueText) &&
        valueText.split('.').every((part) => Number(part) <= 255)
      ) {
        records.push({ type, name: '@', value: valueText });
        continue;
      }
      if (
        host !== zone &&
        type === 'CNAME' &&
        (name === owner || name === host)
      ) {
        const value = valueText?.toLowerCase().replace(/\.$/, '');
        if (
          value &&
          /^[a-z0-9][a-z0-9-]*\.vercel-dns(?:-[0-9]+)?\.(?:com|net)$/.test(
            value,
          )
        ) {
          records.push({ type, name, value });
          continue;
        }
      }
      if (
        type === 'TXT' &&
        (name === '_vercel' ||
          name === `_vercel.${zone}` ||
          (owner !== '@' && name === `_vercel.${owner}`) ||
          name === `_vercel.${host}`) &&
        valueText
      ) {
        const prefix = `vc-domain-verify=${host},`;
        if (
          valueText.startsWith(prefix) &&
          /^[a-zA-Z0-9_-]{8,128}$/.test(valueText.slice(prefix.length))
        ) {
          records.push({ type, name, value: valueText });
          continue;
        }
      }
      throw new Error(
        'Vercel displayed a record outside the approved hostname or supported record types.',
      );
    }
    const website = records.filter(({ type }) => type !== 'TXT');
    if (
      website.length === 0 ||
      website.length > (host === zone ? 4 : 1) ||
      records.length > website.length + 1 ||
      new Set(website.map(({ value }) => value)).size !== website.length
    ) {
      throw new Error(
        'Vercel did not display unambiguous website records and optional ownership verification.',
      );
    }
    return records;
  }

  function statusFor(scope: Element, host: string): VercelDashboardState {
    try {
      const records = parseRecords(scope, host);
      if (statuses(scope, host, validNames).length > 0)
        return {
          kind: 'valid',
          ...(records && { records }),
          configuredHosts: [host],
          httpsReady: statuses(scope, host, configuredNames).length === 1,
        };
      return records
        ? { kind: 'attached', records }
        : working('Waiting for Vercel to display DNS records.');
    } catch (error) {
      return unsupported(
        error instanceof Error
          ? error.message
          : 'The DNS instructions are unavailable.',
      );
    }
  }

  function configureDns(): VercelDashboardState | undefined {
    const dialogs = innermost(find(document, 'dialog,[role="dialog"]'));
    const prompts = dialogs.filter((dialog) =>
      hasHeading(dialog, 'Configure DNS'),
    );
    if (prompts.length === 0) return undefined;
    if (prompts.length !== 1 || !prompts[0])
      return unsupported('Several Vercel DNS prompts are open.');
    const prompt = prompts[0];
    if (redirectFrom) {
      const close = controls(prompt, 'Close');
      if (
        words(prompt, hostname, redirectFrom).length > 0 &&
        close.length === 1 &&
        close[0] &&
        enabled(close[0])
      ) {
        close[0].click();
        return working('Waiting for both domains on the Vercel Domains page.');
      }
      return unsupported(
        'Close the DNS prompt in Vercel to review both website addresses.',
      );
    }
    if (
      words(prompt, 'Preview', 'Development', 'Redirect', 'Redirecting')
        .length > 0
    ) {
      return unsupported(
        'Vercel showed a DNS prompt outside the approved Production attachment.',
      );
    }
    const status = statusFor(prompt, hostname);
    if (status.kind !== 'attached' && status.kind !== 'valid') return status;
    if (
      words(prompt, hostname).length !== 1 &&
      !status.records?.some(({ type }) => type === 'TXT')
    )
      return unsupported(
        'The Vercel DNS prompt does not identify the approved hostname.',
      );
    if (operation === 'refresh' && status.kind === 'attached') {
      const confirm = controls(
        prompt,
        "I've added my records",
        'I’ve added my records',
      );
      if (confirm.length === 1 && confirm[0] && enabled(confirm[0])) {
        confirm[0].click();
        return working('Vercel is checking the published DNS records.');
      }
      if (confirm.length > 1)
        return unsupported(
          'Vercel displayed multiple actions for checking the domain.',
        );
    }
    return status;
  }

  function addForm(root: Element) {
    const fieldSelector =
      'input[placeholder="example.com"],input[name="domain"],input[name="hostname"],input[aria-label="Domain"]';
    const formNames = [
      'Add Domain',
      'Add Domains',
      'Add Existing',
      'Configure Domain',
    ];
    const fields = find(document, fieldSelector).filter(
      (field): field is HTMLInputElement =>
        field instanceof HTMLInputElement && !field.disabled && !field.readOnly,
    );
    if (fields.length !== 1) return undefined;
    const field = fields[0];
    if (!field) return undefined;
    const dialog = field.closest('dialog,[role="dialog"]');
    const form = field.closest('form');
    const panel = dialog ?? (root.contains(field) ? root : null);
    if (
      !panel ||
      !hasHeading(panel, ...formNames) ||
      (form && !panel.contains(form))
    )
      return undefined;
    const submitButtons = controls(
      form ?? panel,
      'Add Domain',
      'Add 0 Domains',
      'Add',
      'Save',
    ).filter((button) => button.matches('button,[role="button"]'));
    if (submitButtons.length !== 1 || !submitButtons[0]) return undefined;
    return { field, panel, submit: submitButtons[0] };
  }

  const checked = (node: Element) =>
    (node instanceof HTMLInputElement && node.checked) ||
    node.getAttribute('aria-checked') === 'true';

  function labelFor(node: HTMLElement) {
    const labels = (node.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .flatMap((id) => {
        const label = document.getElementById(id);
        return label && visible(label) ? [rendered(label)] : [];
      });
    const native =
      node instanceof HTMLInputElement
        ? [...(node.labels ?? [])].filter(visible).map(rendered)
        : [];
    return normalize(
      labels.join(' ') ||
        node.getAttribute('aria-label') ||
        native.join(' ') ||
        rendered(node.closest('label') ?? node),
    ).replace(/\s+\(?Recommended\)?$/i, '');
  }

  function companionOptions(panel: Element) {
    const choices = new Map([
      ['Redirect apex domains to www', www],
      [`Redirect ${zone} to ${www}`, www],
      [`Redirect ${www} to ${zone}`, zone],
      [`Add ${www} and redirect ${zone} to it`, www],
      [`Add ${zone} and redirect ${www} to it`, zone],
    ]);
    return Array.from(
      panel.querySelectorAll<HTMLElement>(
        'input[type="checkbox"],[role="checkbox"]',
      ),
    ).flatMap((node) => {
      const destination = choices.get(labelFor(node));
      return destination ? [{ node, destination }] : [];
    });
  }

  function safeProduction(panel: Element, companion?: Element) {
    if (
      Array.from(
        panel.querySelectorAll(
          'input[type="checkbox"]:checked,[role="checkbox"][aria-checked="true"]',
        ),
      ).some((node) => node !== companion)
    )
      return false;

    const selects = Array.from(
      panel.querySelectorAll<HTMLSelectElement>('select:not(:disabled)'),
    );
    if (hasHeading(panel, 'Add Domains')) {
      const environment = selects[0];
      // The live dialog disables the Production select when Redirect is selected.
      return (
        selects.length === 1 &&
        environment?.getAttribute('aria-label') === 'Environments' &&
        environment.selectedOptions.length === 1 &&
        normalize(environment.selectedOptions[0]?.text ?? '') === 'Production'
      );
    }

    if (
      Array.from(
        panel.querySelectorAll(
          'input[type="radio"]:checked,[role="radio"][aria-checked="true"]',
        ),
      ).some((node) => {
        const native = node instanceof HTMLInputElement ? node : undefined;
        const labelText =
          rendered(node) || rendered(native?.labels?.[0] ?? node);
        return ![
          'Production',
          'Connect to an environment',
          'Connect to an Environment',
        ].includes(labelText);
      })
    )
      return false;

    const destinationInputs = Array.from(
      panel.querySelectorAll<HTMLInputElement>('input[type="hidden"]'),
    );
    if (
      destinationInputs.some(
        ({ name, value }) =>
          (/environment/i.test(name) &&
            value !== 'production' &&
            value !== 'Production') ||
          (/redirect|gitbranch/i.test(name) && value !== ''),
      )
    )
      return false;
    if (
      selects.some(
        (select) =>
          select.selectedOptions.length !== 1 ||
          rendered(select.selectedOptions[0] ?? select) !== 'Production',
      )
    ) {
      return false;
    }
    if (selects.length > 0) return selects.length === 1;
    if (
      words(
        panel,
        'Environment',
        'Connect to an environment',
        'Connect to an Environment',
      ).length > 0
    ) {
      return (
        controls(panel, 'Production').length === 1 ||
        find(
          panel,
          '[role="combobox"],[role="option"][aria-selected="true"],[role="radio"][aria-checked="true"]',
        ).some((node) => rendered(node) === 'Production')
      );
    }
    // The documented single-field Configure Domain page binds to the project default.
    return hasHeading(panel, 'Configure Domain');
  }

  function waitFor<T>(
    read: () => T | undefined,
    timeout: number,
  ): Promise<T | undefined> {
    const existing = read();
    if (existing !== undefined) return Promise.resolve(existing);
    return new Promise((resolve) => {
      const finish = (result: T | undefined) => {
        observer.disconnect();
        clearTimeout(timer);
        resolve(result);
      };
      const observer = new MutationObserver(() => {
        const result = read();
        if (result !== undefined) finish(result);
      });
      const timer = setTimeout(() => finish(read()), timeout);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
    });
  }

  function apexDialog() {
    if (attachment !== zone && attachment !== www) return undefined;
    const expected = redirectFrom
      ? `Add ${hostname} and redirect ${redirectFrom} to it`
      : `Add ${hostname}`;
    const offers = [
      `Add ${www} and redirect ${zone} to it`,
      `Add ${zone} and redirect ${www} to it`,
      `Add ${attachment}`,
    ];
    const dialogs = innermost(find(document, 'dialog,[role="dialog"]'))
      .filter(
        (modal) =>
          hasHeading(modal, 'Add Domain', 'Add Domains') &&
          words(modal, attachment).length > 0,
      )
      .flatMap((modal) => {
        const radios = Array.from(
          modal.querySelectorAll<HTMLElement>(
            'input[type="radio"],[role="radio"]',
          ),
        );
        const labels = radios.map(labelFor);
        const submit = controls(modal, 'Add', 'Add Domain', 'Add Domains');
        const option = radios[labels.indexOf(expected)];
        return radios.length === offers.length &&
          offers.every((choice) => labels.includes(choice)) &&
          option &&
          submit.length === 1 &&
          submit[0]
          ? [{ option, submit: submit[0] }]
          : [];
      });
    return dialogs.length === 1 ? dialogs[0] : undefined;
  }

  async function confirmApex() {
    const dialog = apexDialog();
    if (!dialog || locationProblem() || !enabled(dialog.option))
      return unsupported(
        'Vercel did not offer the approved website addresses.',
      );
    if (!checked(dialog.option)) dialog.option.click();
    const selected = await waitFor(() => {
      const current = apexDialog();
      return current && checked(current.option) && enabled(current.submit)
        ? current
        : undefined;
    }, 2500);
    if (
      !selected ||
      locationProblem() ||
      apexDialog()?.submit !== selected.submit
    )
      return unsupported(
        'Vercel did not confirm the approved website addresses.',
      );
    selected.submit.click();
    return { kind: 'submitted' } as const;
  }

  function inspectCard(
    card: Element,
    host: string,
    destination?: string,
  ): VercelDashboardState {
    if (
      destination
        ? !redirectsTo(card, destination) ||
          words(card, 'Preview', 'Development').length > 0
        : words(card, 'Production').length !== 1 ||
          words(card, 'Redirect', 'Redirecting', 'Redirects to', 'Redirect to')
            .length > 0
    ) {
      return unsupported(
        'Vercel did not show the approved Production website and redirect.',
      );
    }
    const status = statusFor(card, host);
    if (status.kind === 'valid' || status.kind === 'unsupported') return status;
    if (operation === 'refresh') {
      const refresh = controls(
        card,
        ...refreshNames(host),
        "I've added my records",
        'I’ve added my records',
      );
      if (refresh.length === 1 && refresh[0] && enabled(refresh[0])) {
        refresh[0].click();
        return working('Vercel is checking the published DNS records.');
      }
      if (refresh.length > 1)
        return unsupported(
          'Vercel displayed multiple actions for checking the domain.',
        );
    }
    if (status.kind !== 'working') return status;
    const details = controls(
      card,
      ...hostnameStatusLabels(host, pendingNames),
      'Learn more',
      'DNS Records',
    ).filter(
      (node) =>
        node.getAttribute('aria-expanded')?.toLowerCase() !== 'true' &&
        node.getAttribute('aria-selected')?.toLowerCase() !== 'true' &&
        enabled(node),
    );
    if (details.length === 1 && details[0]) details[0].click();
    return status;
  }

  function inspectWebsite(root: Element): VercelDashboardState | undefined {
    const requested = [
      { host: hostname, destination: undefined },
      ...(redirectFrom ? [{ host: redirectFrom, destination: hostname }] : []),
    ];
    const results: VercelDashboardState[] = [];
    let found = false;
    for (const { host, destination } of requested) {
      const cards = domainCards(root, host, destination);
      if (cards.length > 1)
        return unsupported(
          'More than one Vercel entry matches the approved hostname.',
        );
      if (cards[0]) {
        found = true;
        const status = inspectCard(cards[0], host, destination);
        if (status.kind === 'unsupported') return status;
        results.push(status);
      }
    }
    if (!found) return undefined;
    if (!paired) return results[0];
    if (results.length !== requested.length)
      return target.waitingForAttachment
        ? working('Waiting for both approved website addresses in Vercel.')
        : unsupported(
            'Complete the approved website and redirect in Vercel, then check again.',
          );
    const waiting = results.find(
      (result) => !('records' in result) && result.kind !== 'valid',
    );
    if (waiting) return waiting;
    const records = results.flatMap((result) =>
      'records' in result ? (result.records ?? []) : [],
    );
    const configuredHosts = results.flatMap((result) =>
      result.kind === 'valid' ? (result.configuredHosts ?? []) : [],
    );
    return results.every((result) => result.kind === 'valid')
      ? {
          kind: 'valid',
          ...(records.length > 0 && { records }),
          configuredHosts,
          httpsReady: results.every(
            (result) => result.kind === 'valid' && result.httpsReady,
          ),
        }
      : { kind: 'attached', records, configuredHosts };
  }

  const problem = locationProblem();
  if (problem) return problem;
  if (apexDialog()) {
    return operation === 'attach' ? confirmApex() : { kind: 'detached' };
  }
  const dnsPrompt = configureDns();
  if (dnsPrompt) return dnsPrompt;
  const root = dashboardRoot();
  if (!root) return working('Waiting for the Vercel Domains page.');
  const website = inspectWebsite(root);
  if (website) return website;

  const form = addForm(root);
  if (words(root, hostname, ...(redirectFrom ? [redirectFrom] : [])).length > 0)
    return working('Waiting for the exact hostname configuration.');
  if (
    find(root, 'input[type="search"],input[placeholder*="Search"]').some(
      (node) => node instanceof HTMLInputElement && node.value.trim(),
    )
  ) {
    return unsupported(
      'Clear the Vercel domain filter before connecting this hostname.',
    );
  }
  const openers = controls(root, 'Add Existing', 'Add Domain');
  if (!form && (openers.length !== 1 || !openers[0] || !enabled(openers[0])))
    return working('Waiting for the project domain controls.');
  if (operation !== 'attach') {
    return operation === 'inspect'
      ? { kind: 'detached' }
      : working('Vercel has not shown the domain attachment yet.');
  }

  if (!form && openers[0] && enabled(openers[0])) {
    const opener = openers[0];
    if (
      opener instanceof HTMLAnchorElement &&
      (opener.origin !== target.origin ||
        !addPaths.includes(opener.pathname.replace(/\/$/, '')) ||
        opener.search ||
        opener.hash)
    ) {
      return unsupported('Vercel linked to an unrecognized Add Domain page.');
    }
    opener.click();
  }
  const opened =
    form ??
    (await waitFor(() => {
      const currentRoot = dashboardRoot();
      return !locationProblem() && currentRoot
        ? addForm(currentRoot)
        : undefined;
    }, 2_500));
  const openedProblem = locationProblem();
  if (openedProblem) return openedProblem;
  if (!opened) return working('Waiting for the Vercel Add Domain form.');
  const openedRoot = dashboardRoot();
  if (!openedRoot || addForm(openedRoot)?.field !== opened.field)
    return working('The Vercel Add Domain form changed.');
  const companions = companionOptions(opened.panel);
  if (
    (opened.field.value && opened.field.value !== attachment) ||
    companions.length > 1 ||
    !safeProduction(opened.panel, companions[0]?.node)
  ) {
    return unsupported(
      'The Add Domain form contains changes outside the approved Production attachment.',
    );
  }

  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  if (!setter)
    return unsupported('This browser cannot fill the Vercel hostname field.');
  setter.call(opened.field, attachment);
  opened.field.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: attachment,
    }),
  );
  opened.field.dispatchEvent(new Event('change', { bubbles: true }));

  function nextControl(): HTMLElement | undefined {
    const currentRoot = dashboardRoot();
    const current = currentRoot && addForm(currentRoot);
    if (
      !currentRoot ||
      !current ||
      locationProblem() ||
      current.field.value !== attachment ||
      find(current.panel, 'input[role="searchbox"]').some(
        (field) =>
          field instanceof HTMLInputElement &&
          field !== current.field &&
          !field.disabled &&
          field.value.trim() !== '',
      ) ||
      domainCards(currentRoot, hostname).length > 0 ||
      (redirectFrom !== undefined &&
        domainCards(currentRoot, redirectFrom, hostname).length > 0)
    )
      return undefined;
    const options = companionOptions(current.panel);
    const companion = options[0];
    if (options.length > 1 || !safeProduction(current.panel, companion?.node))
      return undefined;
    const listboxes = find(current.panel, '[role="listbox"]');
    if (listboxes.length > 0) {
      const options = listboxes
        .flatMap((node) => find(node, '[role="option"]'))
        .filter(
          (node) =>
            node instanceof HTMLElement &&
            [`Add ${attachment}`, attachment].includes(rendered(node)) &&
            enabled(node),
        );
      return options.length === 1 && options[0] instanceof HTMLElement
        ? options[0]
        : undefined;
    }
    if (!companion && paired && !hasHeading(current.panel, 'Configure Domain'))
      return undefined;
    if (companion) {
      const wanted = paired && companion.destination === hostname;
      if ((paired && !wanted) || !enabled(companion.node)) return undefined;
      if (checked(companion.node) !== wanted) {
        companion.node.click();
        if (checked(companion.node) !== wanted) return undefined;
      }
    }
    return enabled(current.submit) ? current.submit : undefined;
  }

  const control = await waitFor(nextControl, 2_500);
  if (!control)
    return unsupported(
      'Vercel did not offer an unambiguous way to attach the approved hostname.',
    );
  if (control.matches('[role="option"]')) {
    control.click();
    const submit = await waitFor(() => {
      const next = nextControl();
      return next && !next.matches('[role="option"]') ? next : undefined;
    }, 2_500);
    if (!submit || nextControl() !== submit)
      return unsupported(
        'Vercel did not confirm the approved hostname selection.',
      );
    submit.click();
  } else {
    if (nextControl() !== control)
      return unsupported('The Vercel attachment changed before submission.');
    control.click();
  }
  if (
    (attachment === zone || attachment === www) &&
    (await waitFor(apexDialog, 2500))
  )
    return confirmApex();
  return { kind: 'submitted' };
}
