async function openConfiguration(expectedUrl: string) {
  if (location.href !== expectedUrl) return false;
  if (
    document.querySelector('[data-testid="domain-configure-dialog"][data-open]')
  )
    return true;

  const [button, duplicate] = [
    ...document.querySelectorAll<HTMLButtonElement>(
      'button[data-testid="configure"]',
    ),
  ].filter(
    (button) =>
      !button.matches(':disabled, [aria-disabled="true"]') &&
      button.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }),
  );
  if (!button || duplicate) return false;
  button.click();
  return true;
}

export const shortIo = {
  origin: 'https://app.short.io',
  dashboardRoute: /^\/users\/dashboard\/\d+\/links\/?$/,
  setupPath(path: string) {
    if (path === '/domains/list') return '/domains/connect/enter-domain';
    if (path === '/domains/connect' || path.startsWith('/domains/connect/'))
      return;
    return '/domains/list';
  },
  openConfiguration,
};
