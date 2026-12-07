export async function attachCloudflarePagesDomain({
  origin,
  path,
  hostname,
}: {
  origin: string;
  path: string;
  hostname: string;
}): Promise<'waiting' | 'submitted' | 'blocked'> {
  // Chrome serializes this function into the provider tab's isolated world.
  const projectPath = /^\/[a-f0-9]{32}\/pages\/view\/[a-z\d-]+\/domains$/;
  const label = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  const page = location.href;
  if (
    window.top !== window ||
    location.origin !== origin ||
    location.pathname !== path ||
    !projectPath.test(path.replace(/\/$/, '')) ||
    hostname.length > 253 ||
    hostname.split('.').length < 3 ||
    !hostname.split('.').every((part) => label.test(part)) ||
    hostname.endsWith('.pages.dev')
  )
    return 'blocked';

  const main = document.querySelector<HTMLElement>('main,[role="main"]');
  if (!main) return 'waiting';
  const visible = (node: Element) =>
    !node.closest('[hidden],[aria-hidden="true"],[inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const text = (node: HTMLElement) =>
    node.innerText.trim().replace(/\s+/g, ' ');
  const matching = <T extends HTMLElement>(
    scope: ParentNode,
    selector: string,
    expected: string,
  ) =>
    Array.from(scope.querySelectorAll<T>(selector)).filter(
      (node) => visible(node) && text(node) === expected,
    );
  const enabled = (control: HTMLElement) =>
    !control.matches(':disabled,[aria-disabled="true"],[aria-busy="true"]');
  const headings = 'h1,h2,h3,[role="heading"]';
  const hasProviderError = () =>
    Array.from(
      main.querySelectorAll<HTMLElement>('[role="alert"],[role="alertdialog"]'),
    ).some((node) => visible(node) && text(node));
  if (hasProviderError()) return 'blocked';

  if (matching(main, headings, 'CNAME setup').length) return 'waiting';

  const [external, extraExternal] = matching(main, headings, 'My DNS provider');
  if (external) {
    const summary = matching(
      main,
      'p',
      `To set up ${hostname}, you’ll need to configure DNS records.`,
    );
    const scope = external.parentElement;
    if (extraExternal || !scope || summary.length !== 1) return 'blocked';
    const [begin, extraBegin] = matching<HTMLButtonElement>(
      scope,
      'button[type="button"]',
      'Begin CNAME setup',
    );
    if (!begin || extraBegin) return 'blocked';
    if (!enabled(begin)) return 'waiting';
    begin.click();
    return 'submitted';
  }

  if (matching(main, headings, 'Add a custom domain').length === 1) {
    const fields = Array.from(
      main.querySelectorAll<HTMLInputElement>('input[name="domainName"]'),
    ).filter(visible);
    const [field, extraField] = fields;
    if (!field) return 'waiting';
    const form = field.form;
    if (
      extraField ||
      !form ||
      (field.value && field.value !== hostname) ||
      Array.from(field.labels ?? []).filter((item) => text(item) === 'Domain')
        .length !== 1 ||
      field.matches('[aria-invalid="true"]')
    )
      return 'blocked';
    const [next, extraNext] = matching<HTMLButtonElement>(
      form,
      'button[type="submit"]',
      'Continue',
    );
    if (extraNext) return 'blocked';
    if (!enabled(field) || field.readOnly || !next) return 'waiting';
    if (!field.value) {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set?.call(field, hostname);
      field.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText',
          data: hostname,
        }),
      );
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (
      location.href !== page ||
      !form.isConnected ||
      !main.contains(form) ||
      !visible(form) ||
      (form.hasAttribute('action') && form.action !== page) ||
      (form.target && form.target !== '_self') ||
      field.form !== form ||
      form.elements.namedItem('domainName') !== field ||
      field.name !== 'domainName' ||
      !visible(field) ||
      !enabled(field) ||
      field.readOnly ||
      field.value !== hostname ||
      !field.validity.valid ||
      field.matches('[aria-invalid="true"]') ||
      next.form !== form ||
      !form.contains(next) ||
      !visible(next) ||
      next.type !== 'submit' ||
      text(next) !== 'Continue' ||
      next.matches('[formaction],[formmethod],[formtarget]') ||
      hasProviderError()
    )
      return 'blocked';
    if (enabled(next)) next.click();
    return 'waiting';
  }

  if (matching(main, headings, 'Custom domains').length !== 1) return 'waiting';
  const [setup, extraSetup] = matching<HTMLButtonElement>(
    main,
    'button[type="button"]',
    'Set up a custom domain',
  );
  if (extraSetup) return 'blocked';
  if (!setup || !enabled(setup)) return 'waiting';

  const rows = Array.from(
    main.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  );
  if (
    rows.some((row) =>
      Array.from(row.cells).some(
        (cell) => visible(cell) && text(cell).toLowerCase() === hostname,
      ),
    )
  )
    return 'waiting';

  setup.click();
  return 'waiting';
}
