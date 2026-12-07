export async function attachNetlifyDomain({
  origin,
  path,
  zoneName,
  hostname,
}: {
  origin: string;
  path: string;
  zoneName?: string;
  hostname: string;
}): Promise<'waiting' | 'submitted' | 'blocked'> {
  // Chrome serializes this function into the provider tab's isolated world.
  const expected = path.replace(/\/$/, '');
  const page = location.pathname.replace(/\/$/, '');
  const pageUrl = location.href;
  const settings = expected.endsWith('/setup')
    ? expected.slice(0, -'/setup'.length)
    : expected;
  const project = /^\/projects\/([a-z\d][a-z\d-]*)\/domain-management$/.exec(
    settings,
  )?.[1];
  const setup = `${settings}/setup`;
  const apex = zoneName === hostname;
  const labels = hostname.split('.');
  const label = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
  if (
    window.top !== window ||
    location.origin !== origin ||
    !project ||
    page !== expected ||
    hostname.length > 253 ||
    labels.length < (apex ? 2 : 3) ||
    !labels.every((part) => label.test(part)) ||
    hostname.endsWith('.netlify.app')
  )
    return 'blocked';

  const world = globalThis as typeof globalThis & {
    domainConnectorNetlifyInitialDomain?: {
      path: string;
      hostname: string;
      verificationRequested?: true;
    };
  };
  const main = document.querySelector('main,[role="main"]');
  if (!main) return 'waiting';
  const painted = (node: Element) =>
    !node.closest('[hidden]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const visible = (node: Element) =>
    painted(node) && !node.closest('[aria-hidden="true"],[inert]');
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
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role="dialog"],[role="alertdialog"],dialog[open]',
    ),
  ).filter(visible);
  const blockedForm = (form: HTMLElement) => {
    const message = text(form).toLowerCase();
    return (
      [
        'to verify ownership',
        'not owned by your netlify account',
        'already registered to another team',
        'transfer this domain',
        'upgrade your plan',
      ].some((phrase) => message.includes(phrase)) ||
      Array.from(
        form.querySelectorAll<HTMLElement>(
          '[role="alert"],[role="alertdialog"],iframe',
        ),
      ).some(
        (node) => visible(node) && (node.tagName === 'IFRAME' || text(node)),
      )
    );
  };

  function externalForm(scope: ParentNode, inputLabel: string) {
    return Array.from(
      scope.querySelectorAll<HTMLInputElement>(
        'input[name="domain"][type="text"]',
      ),
    ).filter(
      (input) =>
        visible(input) &&
        Array.from(input.labels ?? []).filter(
          (item) => text(item) === inputLabel,
        ).length === 1,
    );
  }

  function useField(field: HTMLInputElement) {
    if (field.value && field.value !== hostname) return 'blocked';
    if (field.matches('[aria-invalid="true"]')) return 'blocked';
    if (!enabled(field) || field.readOnly) return 'waiting';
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
    return field.value === hostname ? 'ready' : 'blocked';
  }

  function isCurrentSubmit(
    scope: Element,
    form: HTMLFormElement,
    field: HTMLInputElement,
    submit: HTMLButtonElement,
    action: string,
  ) {
    return (
      location.href === pageUrl &&
      form.isConnected &&
      scope.contains(form) &&
      visible(form) &&
      (!form.hasAttribute('action') || form.action === pageUrl) &&
      (!form.target || form.target === '_self') &&
      field.form === form &&
      form.elements.namedItem('domain') === field &&
      field.name === 'domain' &&
      visible(field) &&
      enabled(field) &&
      !field.readOnly &&
      field.value === hostname &&
      field.validity.valid &&
      !field.matches('[aria-invalid="true"]') &&
      submit.form === form &&
      form.contains(submit) &&
      visible(submit) &&
      submit.type === 'submit' &&
      text(submit) === action &&
      !submit.matches('[formaction],[formmethod],[formtarget]') &&
      !blockedForm(form)
    );
  }

  if (page === setup) {
    // Netlify also serves this page on direct navigation for configured projects.
    // Entering it through the empty production-domain list is the safety check.
    const entry = world.domainConnectorNetlifyInitialDomain;
    if (
      entry?.path !== settings ||
      entry.hostname !== hostname ||
      dialogs.length
    )
      return 'blocked';
    if (
      matching(
        main,
        headings,
        'Add your existing custom domain to your project',
      ).length !== 1
    )
      return 'waiting';
    const [field, extraField] = externalForm(
      main,
      'Custom domain or subdomain',
    );
    if (!field) return 'waiting';
    if (extraField || !field.form) return 'blocked';
    const form = field.form;
    if (blockedForm(form)) return 'blocked';
    if (matching(form, 'button[type="submit"]', 'Add subdomain').length) {
      // Netlify uses this form to update the primary domain. Leave that choice
      // to the user even if the primary domain list was empty when we opened it.
      delete world.domainConnectorNetlifyInitialDomain;
      return 'blocked';
    }
    const [addDomain, extraAddDomain] = matching<HTMLButtonElement>(
      form,
      'button[type="submit"]',
      'Add domain',
    );
    if (addDomain) {
      if (
        !apex ||
        extraAddDomain ||
        !entry.verificationRequested ||
        !Array.from(form.querySelectorAll('p')).some(
          (node) =>
            visible(node) &&
            text(node).startsWith(
              `${hostname} found! To connect it to your site,`,
            ),
        ) ||
        !isCurrentSubmit(main, form, field, addDomain, 'Add domain')
      )
        return 'blocked';
      if (!enabled(addDomain)) return 'waiting';
      delete world.domainConnectorNetlifyInitialDomain;
      addDomain.click();
      return 'submitted';
    }
    const [verify, extraVerify] = matching<HTMLButtonElement>(
      form,
      'button[type="submit"]',
      'Verify',
    );
    if (extraVerify) return 'blocked';
    if (!verify) {
      return Array.from(
        form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
      ).some((button) => visible(button) && !enabled(button))
        ? 'waiting'
        : 'blocked';
    }
    const state = useField(field);
    if (state !== 'ready') return state;
    if (!isCurrentSubmit(main, form, field, verify, 'Verify')) return 'blocked';
    if (enabled(verify) && !entry.verificationRequested) {
      if (apex) entry.verificationRequested = true;
      verify.click();
    }
    return 'waiting';
  }

  const production = main.querySelector(
    'section[aria-labelledby="card-title-Production-domains"]',
  );
  if (!production || !painted(production)) return 'waiting';
  const target = `${project}.netlify.app`;
  const defaultSite = Array.from(
    production.querySelectorAll<HTMLAnchorElement>('a[href]'),
  ).filter(
    (link) =>
      painted(link) &&
      link.hostname === target &&
      link.pathname === '/' &&
      text(link) === target,
  );
  if (defaultSite.length !== 1) return 'waiting';

  const hasDomainLabel = (label: string) =>
    Array.from(production.querySelectorAll<HTMLElement>('p,span,strong')).some(
      (node) => painted(node) && text(node) === label,
    );

  // Netlify pairs the root and www when configuring the project's primary
  // domain. The alias form adds a single hostname and leaves that primary set.
  if (apex && hasDomainLabel('Primary domain')) return 'blocked';

  if (
    Array.from(production.querySelectorAll<HTMLElement>('a,code,p,span')).some(
      (node) => painted(node) && text(node).toLowerCase() === hostname,
    )
  )
    return 'waiting';

  if (dialogs.length) {
    const [dialog, extraDialog] = dialogs;
    if (
      !dialog ||
      extraDialog ||
      !hasDomainLabel('Primary domain') ||
      dialog.getAttribute('aria-label') !== 'Add domain alias' ||
      matching(dialog, headings, 'Add domain alias').length !== 1
    )
      return 'blocked';
    const [field, extraField] = externalForm(dialog, 'Domain alias');
    if (!field || extraField || !field.form || !dialog.contains(field.form))
      return 'blocked';
    const form = field.form;
    if (blockedForm(form)) return 'blocked';
    const [save, extraSave] = matching<HTMLButtonElement>(
      form,
      'button[type="submit"]',
      'Save',
    );
    if (!save || extraSave) return 'blocked';
    const state = useField(field);
    if (state !== 'ready') return state;
    if (
      !hasDomainLabel('Primary domain') ||
      !isCurrentSubmit(dialog, form, field, save, 'Save')
    )
      return 'blocked';
    if (!enabled(save)) return 'waiting';
    save.click();
    return 'submitted';
  }

  const [alias, extraAlias] = matching<HTMLButtonElement>(
    production,
    'button[type="button"]',
    'Add domain alias',
  );
  if (extraAlias) return 'blocked';
  if (alias) {
    if (!hasDomainLabel('Primary domain')) return 'blocked';
    if (enabled(alias)) alias.click();
    return 'waiting';
  }

  // The first-domain setup becomes the primary. Do not enter it if a domain is
  // already configured, even if a stale menu remains visible.
  if (hasDomainLabel('Primary domain') || hasDomainLabel('Domain alias'))
    return 'blocked';

  const [owned, extraOwned] = matching<HTMLElement>(
    production,
    'button,[role="menuitem"],[role="option"]',
    'Add a domain you already own',
  );
  if (extraOwned) return 'blocked';
  if (owned && enabled(owned)) {
    world.domainConnectorNetlifyInitialDomain = { path: settings, hostname };
    owned.click();
    return 'waiting';
  }

  const [add, extraAdd] = matching<HTMLButtonElement>(
    production,
    'button[type="button"]',
    'Add a domain',
  );
  if (extraAdd) return 'blocked';
  if (add && enabled(add) && add.getAttribute('aria-expanded') !== 'true')
    add.click();
  return 'waiting';
}
