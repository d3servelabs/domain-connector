export async function getGitLabPagesSettingsPath({
  origin,
  path,
}: {
  origin: string;
  path: string;
}): Promise<string | undefined> {
  const project = path.replace(/\/$/, '');
  if (
    window.top !== window ||
    location.origin !== origin ||
    location.pathname !== path ||
    location.search ||
    location.hash ||
    document.body.dataset.page !== 'projects:show' ||
    document.body.dataset.projectFullPath !== project.slice(1)
  )
    return;

  const settings = `${project}/pages`;
  // GitLab keeps the project-specific Pages link inside the collapsed Deploy menu.
  const links = Array.from(
    document.querySelectorAll<HTMLAnchorElement>(
      '[data-testid="nav-container"] [aria-label="Deploy"] a[data-testid="nav-item-link"][href]',
    ),
  ).filter(
    (link) =>
      link.href === `${origin}${settings}` &&
      !link.matches('[data-method],[data-turbo-method],[download]') &&
      link.textContent?.trim() === 'Pages',
  );
  if (links.length === 1) return settings;
}

export async function getGitLabPagesDomainPath({
  origin,
  path,
  hostname,
}: {
  origin: string;
  path: string;
  hostname: string;
}): Promise<string | undefined> {
  const pages = path.replace(/\/$/, '');
  const domainsHash = '#domains-settings';
  const { hash } = location;
  const label = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  if (
    window.top !== window ||
    location.origin !== origin ||
    location.pathname !== path ||
    location.search ||
    (hash && hash !== '#overview' && hash !== domainsHash) ||
    !/^\/(?:[\w.-]+\/)+[\w.-]+\/pages$/.test(pages) ||
    document.body.dataset.page !== 'projects:pages:show' ||
    document.body.dataset.projectFullPath !==
      pages.slice(1, -'/pages'.length) ||
    !hostname.includes('.') ||
    hostname.length > 253 ||
    !hostname.split('.').every((part) => label.test(part))
  )
    return;

  const visible = (node: Element) =>
    !node.closest('[hidden],[aria-hidden="true"],[inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const canOpen = (link: HTMLAnchorElement) =>
    (!link.target || link.target === '_self') &&
    !link.matches(
      '[data-method],[data-turbo-method],[download],[aria-disabled="true"]',
    ) &&
    link.getAttribute('aria-label') !== 'Remove domain';
  const tabs = Array.from(
    document.querySelectorAll<HTMLAnchorElement>(
      'main [role="tablist"] a[role="tab"][aria-controls="domains-settings"][href="#domains-settings"]',
    ),
  ).filter(
    (tab) =>
      visible(tab) &&
      canOpen(tab) &&
      tab.href === `${origin}${path}${domainsHash}` &&
      tab.innerText.trim() === 'Domains & settings',
  );
  const [tab] = tabs;
  if (tabs.length !== 1 || !tab?.id) return;

  if (hash !== domainsHash) return `${path}${domainsHash}`;
  if (tab.getAttribute('aria-selected') !== 'true') return;
  const panels = Array.from(
    document.querySelectorAll('main #domains-settings[role="tabpanel"]'),
  ).filter(
    (panel) =>
      visible(panel) && panel.getAttribute('aria-labelledby') === tab.id,
  );
  const [panel] = panels;
  if (!panel || panels.length !== 1) return;

  const links = Array.from(
    panel.querySelectorAll<HTMLAnchorElement>('a[href]'),
  ).filter(visible);
  const domainPath = `${pages}/domains/${hostname}`;
  const existing = links.filter(
    (link) => link.href === `${origin}${domainPath}`,
  );
  if (existing.length) return existing.some(canOpen) ? domainPath : undefined;
  const create = links.filter(
    (link) =>
      canOpen(link) &&
      link.href === `${origin}${pages}/domains/new` &&
      link.innerText.trim() === 'Add domain',
  );
  if (create.length === 1) return create[0]?.pathname;
}

export async function attachGitLabPagesDomain({
  origin,
  path,
  hostname,
}: {
  origin: string;
  path: string;
  hostname: string;
}): Promise<'waiting' | 'submitted' | 'blocked'> {
  const pagePath = path.replace(/\/$/, '');
  const actionPath = /^(\/(?:[\w.-]+\/)+[\w.-]+\/pages\/domains)\/new$/.exec(
    pagePath,
  )?.[1];
  const label = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  const locationMatches = () =>
    window.top === window &&
    location.origin === origin &&
    location.pathname === path &&
    !location.search &&
    !location.hash;
  if (
    !locationMatches() ||
    !actionPath ||
    !hostname.includes('.') ||
    hostname.length > 253 ||
    !hostname.split('.').every((part) => label.test(part))
  )
    return 'blocked';

  const visible = (node: Element) =>
    !node.closest('[hidden],[aria-hidden="true"],[inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const expectedAction = `${origin}${actionPath}`;
  const forms = Array.from(
    document.querySelectorAll<HTMLFormElement>('main form.fieldset-form'),
  ).filter((form) => visible(form) && form.action === expectedAction);
  const [form] = forms;
  if (!form || forms.length !== 1)
    return document.readyState === 'complete' ? 'blocked' : 'waiting';

  const fields = Array.from(
    form.querySelectorAll<HTMLInputElement>(
      'input#pages_domain_domain[name="pages_domain[domain]"]',
    ),
  ).filter(visible);
  const [field] = fields;
  if (!field || fields.length !== 1) return 'blocked';

  const canWrite = () =>
    form.isConnected &&
    visible(form) &&
    form.action === expectedAction &&
    form.method === 'post' &&
    (!form.target || form.target === '_self') &&
    field.form === form &&
    field.name === 'pages_domain[domain]' &&
    form.elements.namedItem('pages_domain[domain]') === field &&
    visible(field) &&
    field.type === 'text' &&
    !field.readOnly &&
    !field.matches(':disabled,[aria-disabled="true"]') &&
    field.defaultValue === '' &&
    !Array.from(form.querySelectorAll('textarea')).some(
      (textarea) => !textarea.disabled && textarea.value !== '',
    );
  if (!canWrite() || field.value !== '') return 'blocked';

  const buttons = Array.from(
    form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
  ).filter(
    (button) =>
      visible(button) && button.innerText.trim() === 'Create new domain',
  );
  const [save] = buttons;
  if (!save || buttons.length !== 1) return 'blocked';
  const isSave = () =>
    save.isConnected &&
    save.form === form &&
    visible(save) &&
    save.type === 'submit' &&
    save.innerText.trim() === 'Create new domain' &&
    !save.matches('[formaction],[formmethod],[formtarget]');
  if (!isSave()) return 'blocked';

  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  if (!setter) return 'blocked';

  // Only fill the address. GitLab's native form retains its certificate choice.
  setter.call(field, hostname);
  field.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: hostname,
    }),
  );
  field.dispatchEvent(new Event('change', { bubbles: true }));
  if (
    !locationMatches() ||
    !canWrite() ||
    field.value !== hostname ||
    !field.validity.valid ||
    field.matches('[aria-invalid="true"]') ||
    !isSave() ||
    save.matches(':disabled,[aria-disabled="true"]')
  )
    return 'blocked';

  save.click();
  return 'submitted';
}
