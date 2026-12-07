export async function getGitHubPagesSettingsPath({
  origin,
  path,
}: {
  origin: string;
  path: string;
}): Promise<string | undefined> {
  const repository = path.replace(/\/$/, '');
  if (
    window.top !== window ||
    location.origin !== origin ||
    location.pathname !== path ||
    !/^\/[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(repository)
  )
    return;

  const settings = `${repository}/settings`;
  const links = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[href]'),
  ).filter(
    (link) =>
      link.href === `${origin}${settings}` &&
      link.innerText.trim() === 'Settings' &&
      !link.closest('[hidden],[aria-hidden="true"],[inert]') &&
      link.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
  );
  if (links.length === 1) return `${settings}/pages`;
}

export async function attachGitHubPagesDomain({
  origin,
  path,
  hostname,
}: {
  origin: string;
  path: string;
  hostname: string;
}): Promise<'waiting' | 'submitted' | 'blocked'> {
  const pagePath = path.replace(/\/$/, '');
  const expectedAction = `${origin}${pagePath}/cname`;
  const label = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  const locationMatches = () =>
    window.top === window &&
    location.origin === origin &&
    location.pathname === path &&
    !location.search &&
    !location.hash;
  if (
    !locationMatches() ||
    !/^\/[a-z\d][a-z\d-]*\/[a-z\d_.-]+\/settings\/pages$/i.test(pagePath) ||
    !hostname.includes('.') ||
    hostname.length > 253 ||
    !hostname.split('.').every((part) => label.test(part))
  )
    return 'blocked';

  const visible = (node: Element) =>
    !node.closest('[hidden],[aria-hidden="true"],[inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const fields = Array.from(
    document.querySelectorAll<HTMLInputElement>(
      'main input#pages-cname-field[name="cname"]',
    ),
  ).filter(visible);
  const [field] = fields;
  if (!field || fields.length !== 1)
    return document.readyState === 'complete' ? 'blocked' : 'waiting';

  const form = field.form;
  const canWrite = () =>
    !!form &&
    form.isConnected &&
    field.form === form &&
    field.name === 'cname' &&
    form.elements.namedItem('cname') === field &&
    visible(form) &&
    visible(field) &&
    field.type === 'text' &&
    !field.readOnly &&
    !field.matches(':disabled,[aria-disabled="true"]') &&
    field.defaultValue === '' &&
    form.action === expectedAction &&
    form.method === 'post' &&
    (!form.target || form.target === '_self') &&
    !form.querySelector('input[type="submit"][value="Remove"]:enabled');
  if (!form || !canWrite() || field.value !== '') return 'blocked';

  const buttons = Array.from(
    form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
  ).filter((button) => visible(button) && button.innerText.trim() === 'Save');
  const [save] = buttons;
  if (!save || buttons.length !== 1) return 'blocked';
  const isSave = () =>
    save.isConnected &&
    save.form === form &&
    visible(save) &&
    save.type === 'submit' &&
    save.innerText.trim() === 'Save' &&
    !save.matches('[formaction],[formmethod],[formtarget]');
  if (!isSave()) return 'blocked';

  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  if (!setter) return 'blocked';

  setter.call(field, hostname);
  field.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: hostname,
    }),
  );
  field.dispatchEvent(new Event('change', { bubbles: true }));

  const saveDisabled = () => save.matches(':disabled,[aria-disabled="true"]');
  // GitHub enables Save after reacting to the input change.
  if (saveDisabled()) {
    await new Promise<void>((resolve) => {
      const finish = () => {
        observer.disconnect();
        clearTimeout(timeout);
        resolve();
      };
      const observer = new MutationObserver(() => {
        if (!saveDisabled()) finish();
      });
      const timeout = setTimeout(finish, 1_500);
      observer.observe(save, {
        attributes: true,
        attributeFilter: ['disabled', 'aria-disabled'],
      });
    });
  }
  if (
    !locationMatches() ||
    !canWrite() ||
    field.value !== hostname ||
    !field.validity.valid ||
    field.matches('[aria-invalid="true"]') ||
    !isSave() ||
    saveDisabled()
  )
    return 'blocked';

  save.click();
  return 'submitted';
}
