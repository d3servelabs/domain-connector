import type { HostedSiteDashboard } from '../../bridge/browser-connection/hosted-site';

export async function inspectNetlifyDashboard({
  origin,
  path,
  zoneName,
  hostname: selectedHostname,
}: {
  origin: string;
  path: string;
  zoneName?: string;
  hostname?: string;
}): Promise<HostedSiteDashboard | undefined> {
  const projectPath = /^\/projects\/([a-z\d][a-z\d-]*)\/domain-management$/i;
  const pagePath = location.pathname.replace(/\/$/, '');
  const project = projectPath.exec(pagePath)?.[1];
  const onProject = () =>
    window.top === window &&
    location.origin === origin &&
    location.pathname.replace(/\/$/, '') === pagePath;
  if (!project || !onProject() || pagePath !== path.replace(/\/$/, '')) return;

  const target = `${project.toLowerCase()}.netlify.app`;
  const painted = (node: Element) =>
    !node.closest('[hidden]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const visible = (node: Element) =>
    painted(node) && !node.closest('[aria-hidden="true"],[inert]');
  const read = (node: Element) =>
    (node instanceof HTMLElement ? node.innerText : '')
      .replace(/\s+/g, ' ')
      .trim();
  const dialogs = () =>
    Array.from(
      document.querySelectorAll(
        'dialog[open],[role="dialog"],[role="alertdialog"]',
      ),
    ).filter(visible);
  const find = (scope: ParentNode, selector: string, isVisible = visible) =>
    Array.from(scope.querySelectorAll(selector)).filter(isVisible);
  const controls = 'button,a,[role="button"]';
  const controlMatches = (node: Element, labels: string[]) =>
    labels.includes(read(node)) ||
    labels.includes(node.getAttribute('aria-label')?.trim() ?? '');
  const pending = ['Awaiting External DNS', 'Pending DNS verification'];
  const rowTypes = new Set([
    'Primary domain',
    'Domain alias',
    'Redirects automatically to primary domain',
  ]);
  const normalize = (value: string) => value.toLowerCase().replace(/\.$/, '');
  const hostnamePattern =
    /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  const supportsHostname = (hostname: string) =>
    (!selectedHostname || hostname === selectedHostname) &&
    (!zoneName ||
      hostname === zoneName ||
      (hostname.endsWith(`.${zoneName}`) && hostname !== `www.${zoneName}`));

  function readRows() {
    if (!onProject()) return;
    // Netlify may make the production rows inert while a dialog is open.
    const rowVisibility = dialogs().length ? painted : visible;
    const options = (scope: ParentNode) =>
      find(scope, controls, rowVisibility).filter((node) =>
        controlMatches(node, ['Options']),
      );
    const headings = find(
      document,
      'h1,h2,h3,[role="heading"]',
      rowVisibility,
    ).filter((node) => read(node) === 'Production domains');
    if (headings.length !== 1) return;

    let production = headings[0]?.parentElement;
    while (production && production !== document.body) {
      const defaultLinks = find(production, 'a[href]', rowVisibility).filter(
        (node) =>
          node instanceof HTMLAnchorElement &&
          node.hostname === target &&
          node.pathname === '/' &&
          normalize(read(node)) === target,
      );
      if (defaultLinks.length === 1 && options(production).length > 0) break;
      production = production.parentElement;
    }
    if (!production || production === document.body) return;

    const section = production;
    const pendingControls = (scope: ParentNode) =>
      find(scope, controls, rowVisibility).filter((node) =>
        controlMatches(node, pending),
      );
    function readRow(option: Element) {
      for (
        let row = option.parentElement;
        row && row !== section;
        row = row.parentElement
      ) {
        if (options(row).length !== 1) break;
        const words = find(
          row,
          'a,code,div,h3,h4,p,span,strong',
          rowVisibility,
        ).map(read);
        if (!words.some((word) => rowTypes.has(word))) continue;
        const names = new Set(
          words
            .map(normalize)
            .filter((name) => name.length <= 253 && hostnamePattern.test(name)),
        );
        const [hostname] = names;
        if (names.size !== 1 || !hostname || hostname.endsWith('.netlify.app'))
          break;

        const checks = pendingControls(row);
        if (checks.length > 1) break;
        const check = checks[0];
        const verified =
          !check &&
          (words.some((word) =>
            /^DNS (?:verified|verification successful)$/i.test(word),
          ) ||
            find(row, 'a.success[href]', rowVisibility).some(
              (link) =>
                link instanceof HTMLAnchorElement &&
                (link.protocol === 'https:' || link.protocol === 'http:') &&
                link.hostname === hostname &&
                link.pathname === '/' &&
                normalize(read(link)) === hostname,
            ));
        return { hostname, check, verified };
      }
    }
    const rows = options(section).flatMap((option) => readRow(option) ?? []);
    if (new Set(rows.map(({ hostname }) => hostname)).size !== rows.length)
      return;
    return {
      rows,
      complete: pendingControls(section).every((check) =>
        rows.some((row) => row.check === check),
      ),
    };
  }

  const isDnsDialog = (modal: Element) =>
    find(modal, 'h1,h2,h3,[role="heading"]').some((heading) =>
      ['pending external dns verification', 'configure external dns'].includes(
        normalize(read(heading)),
      ),
    );

  function hasCname(
    modal: Element,
    hostname: string,
    isBoundOwner: (owner: string) => boolean,
  ) {
    const prefix = 'set up netlify dns for ';
    const bindings = find(modal, 'a,button')
      .map((control) => normalize(read(control)))
      .filter((label) => label.startsWith(prefix));
    if (bindings.some((label) => label !== prefix + hostname)) return false;
    const relative = zoneName
      ? hostname.slice(0, -zoneName.length - 1)
      : undefined;
    const matchesOwner = (owner: string) =>
      owner.length > 0 &&
      (owner === hostname ||
        (relative === undefined
          ? hostname.startsWith(`${owner}.`)
          : owner === relative)) &&
      (bindings.length > 0 || isBoundOwner(owner));
    return find(modal, 'code,div,li,p,pre,tr').some((node) => {
      const snippet = normalize(read(node));
      const words = snippet.split(' ').map(normalize);
      if (
        words.length === 3 &&
        words[0] &&
        matchesOwner(words[0]) &&
        words[1] === 'cname' &&
        words[2] === target
      )
        return true;
      const instruction =
        /^(?:add|create) a cname record for ([a-z0-9.-]+) (?:that points|pointing) to ([a-z0-9.-]+)$/.exec(
          snippet,
        );
      return (
        !!instruction?.[1] &&
        matchesOwner(instruction[1]) &&
        instruction[2] === target
      );
    });
  }

  function readDomain(
    modal: Element,
    hostname: string,
    paired: boolean,
    isBoundOwner: (owner: string) => boolean,
  ): HostedSiteDashboard['domains'][number] | undefined {
    if (
      paired &&
      (!zoneName || zoneName === hostname) &&
      find(modal, 'pre').some((record) => {
        const [owner, type, address, extra] = read(record).split(' ');
        return (
          owner?.toLowerCase() === hostname &&
          type === 'A' &&
          address === '75.2.60.5' &&
          !extra
        );
      })
    ) {
      // Netlify's standard apex setup pairs this A record with a CNAME from
      // the saved www hostname to the default site URL read from this project.
      return { hostname, verified: false, netlifyApex: true };
    }
    if (hostname !== zoneName && hasCname(modal, hostname, isBoundOwner))
      return { hostname, verified: false };
  }

  function canClick(control: Element | undefined): control is HTMLElement {
    return (
      ((control instanceof HTMLButtonElement &&
        (!control.form || control.type === 'button')) ||
        (control instanceof HTMLAnchorElement &&
          control.origin === origin &&
          control.pathname === location.pathname &&
          control.search === location.search &&
          !control.matches('[download],[data-method],[data-turbo-method]') &&
          (!control.target || control.target === '_self'))) &&
      control.isConnected &&
      visible(control) &&
      !control.matches(':disabled,[aria-disabled="true"]')
    );
  }

  async function waitForDialog(readDialog: () => Element | undefined) {
    const current = readDialog();
    if (current) return current;
    return new Promise<Element | undefined>((resolve) => {
      const finish = (dialog?: Element) => {
        observer.disconnect();
        clearTimeout(timeout);
        resolve(dialog);
      };
      const observer = new MutationObserver(() => {
        const dialog = readDialog();
        if (dialog) finish(dialog);
      });
      const timeout = setTimeout(() => finish(readDialog()), 1_500);
      observer.observe(document.documentElement, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
  }

  const activeDialogs = dialogs();
  if (activeDialogs.length > 1) return;
  const active = activeDialogs[0];
  const saved = readRows();
  if (!saved) return;
  const rows = saved.rows.filter(({ hostname }) => supportsHostname(hostname));
  const companion = (hostname: string, from = saved.rows) =>
    from.find((row) => row.hostname === `www.${hostname}`);
  const candidates = rows.filter(
    ({ hostname, check }) =>
      check &&
      // With no address selected in the DNS dashboard, prefer the apex's DNS instructions
      // when the two paired addresses are the pending rows.
      !(
        !zoneName &&
        hostname.startsWith('www.') &&
        rows.some((row) => row.hostname === hostname.slice(4) && row.check)
      ),
  );
  // Chrome runs these probes in the same isolated world for this document.
  const world = globalThis as typeof globalThis & {
    domainConnectorNetlifyDnsDialogs?: WeakMap<Element, Element>;
  };
  world.domainConnectorNetlifyDnsDialogs ??= new WeakMap();
  const bindings = world.domainConnectorNetlifyDnsDialogs;
  let captured: HostedSiteDashboard['domains'][number] | undefined;
  if (active && isDnsDialog(active)) {
    const bound = candidates.flatMap(
      ({ hostname, check }) =>
        readDomain(
          active,
          hostname,
          Boolean(companion(hostname)),
          (owner) =>
            bindings.get(active) === check ||
            (saved.complete &&
              saved.rows.every(
                (row) =>
                  row.hostname === hostname ||
                  (row.hostname !== owner &&
                    !row.hostname.startsWith(`${owner}.`)),
              )),
        ) ?? [],
    );
    if (bound.length > 1) return;
    captured = bound[0];
  }

  const candidate = candidates.length === 1 ? candidates[0] : undefined;
  const check = candidate?.check;
  if (!dialogs().length && onProject() && candidate && canClick(check)) {
    check.click();
    const readDialog = () => {
      const modals = dialogs();
      const [dialog] = modals;
      return dialog &&
        modals.length === 1 &&
        isDnsDialog(dialog) &&
        readDomain(
          dialog,
          candidate.hostname,
          Boolean(companion(candidate.hostname)),
          () => true,
        )
        ? dialog
        : undefined;
    };
    const dialog = await waitForDialog(readDialog);
    const currentRows = dialog && readRows()?.rows;
    if (
      dialog &&
      dialog === readDialog() &&
      currentRows?.some(
        (row) => row.hostname === candidate.hostname && row.check === check,
      )
    ) {
      captured = readDomain(
        dialog,
        candidate.hostname,
        Boolean(companion(candidate.hostname, currentRows)),
        () => true,
      );
      if (captured) bindings.set(dialog, check);
    }
  }

  const domains = rows.flatMap<HostedSiteDashboard['domains'][number]>(
    ({ hostname, verified }) =>
      captured?.hostname === hostname
        ? [captured]
        : verified && (hostname !== zoneName || companion(hostname)?.verified)
          ? [
              {
                hostname,
                verified: true,
                statusOnly: true,
                ...(companion(hostname)?.verified && { netlifyApex: true }),
              },
            ]
          : [],
  );
  return domains.length > 0 && onProject()
    ? {
        domains,
        ...(domains.some(({ statusOnly }) => !statusOnly) && { target }),
      }
    : undefined;
}
