import type { HostedSiteDashboard } from '../../bridge/browser-connection/hosted-site';

export async function inspectGitHubPagesDashboard({
  origin,
  path,
  zoneName,
}: {
  origin: string;
  path: string;
  zoneName?: string;
}): Promise<HostedSiteDashboard | undefined> {
  const pagePath = location.pathname.replace(/\/$/, '');
  const owner = /^\/([a-z\d][a-z\d-]*)\/[a-z\d_.-]+\/settings\/pages$/i.exec(
    pagePath,
  )?.[1];
  if (
    window.top !== window ||
    location.origin !== origin ||
    pagePath !== path.replace(/\/$/, '') ||
    !owner
  ) {
    return undefined;
  }

  const target = `${owner.toLowerCase()}.github.io`;
  const visible = (node: Element) =>
    !node.closest('[hidden],[aria-hidden="true"],[inert]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const read = (node: Element) =>
    (node instanceof HTMLElement ? node.innerText : '')
      .replace(/\s+/g, ' ')
      .trim();
  const find = (scope: ParentNode, selector: string) =>
    Array.from(scope.querySelectorAll(selector)).filter(visible);
  const sections = find(document, 'main .js-pages-domain-status');
  const [section] = sections;
  if (!section || sections.length !== 1) return;
  const inputs = find(section, 'input#pages-cname-field[name="cname"]');
  const [input] = inputs;
  if (
    inputs.length !== 1 ||
    !(input instanceof HTMLInputElement) ||
    !input.form
  )
    return;
  const action = new URL(input.form.action);
  // The CNAME form only exposes Remove after GitHub has saved the domain.
  if (
    action.origin !== origin ||
    action.pathname !== `${pagePath}/cname` ||
    find(input.form, 'input[type="submit"][value="Remove"]').length !== 1 ||
    !find(input.form, 'code').some(
      (node) => read(node).toLowerCase() === target,
    )
  )
    return;
  // The editable value can change before Save, so require the rendered value.
  const hostname = input.defaultValue.trim().toLowerCase();
  if (
    input.value.trim().toLowerCase() !== hostname ||
    hostname.length > 253 ||
    !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(
      hostname,
    ) ||
    hostname === target ||
    (zoneName && hostname !== zoneName && !hostname.endsWith(`.${zoneName}`))
  ) {
    return undefined;
  }
  const verified = find(section, '[role="status"],div,span,strong,p').some(
    (node) => /^DNS check successful\.?$/i.test(read(node)),
  );
  return { target, domains: [{ hostname, verified }] };
}
