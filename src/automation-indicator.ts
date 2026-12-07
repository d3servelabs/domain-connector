// Chrome serializes injected functions without their module scope.
export function setAutomationIndicator(
  operationId: string,
  origin?: string,
  label?: string,
) {
  const realm = globalThis as typeof globalThis & {
    domainConnectorActivity?: {
      host: HTMLElement;
      timers: Map<string, number>;
    };
  };
  const busyTimeoutMs = 60_000;
  const lingerMs = 900;

  if (origin && (location.origin !== origin || !document.body || !label))
    return false;

  if (origin && label && !realm.domainConnectorActivity) {
    const host = document.createElement('div');
    host.dataset.testid = 'extension.automation.indicator';
    host.style.cssText =
      'all: initial; position: fixed; inset-block-end: 16px; inset-inline-end: 16px; max-inline-size: calc(100dvw - 32px); z-index: 2147483647; pointer-events: none;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const styles = document.createElement('style');
    styles.textContent = `
      span {
        box-sizing: border-box; display: inline-flex; align-items: center;
        gap: 8px; max-inline-size: 100%; min-block-size: 32px;
        padding: 6px 12px; border: 1px solid oklch(100% 0 none / 16%); border-radius: 999px;
        background: oklch(23% 0 none); color: oklch(96% 0 none);
        box-shadow: 0 2px 6px oklch(0% 0 none / 18%);
        font: 500 13px/1.4 system-ui, sans-serif; overflow-wrap: anywhere;
      }
      span::before {
        content: ''; box-sizing: border-box; flex: none;
        inline-size: 1em; block-size: 1em;
        border: 1.5px solid oklch(75.85% 0.1804 155.5 / 28%);
        border-inline-start-color: oklch(75.85% 0.1804 155.5); border-radius: 50%;
      }
      @media (prefers-reduced-motion: no-preference) {
        span::before { animation: spin 850ms linear infinite; }
      }
      @keyframes spin { to { transform: rotate(1turn); } }
    `;
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    shadow.append(styles, status);
    document.body.append(host);
    status.textContent = label;
    realm.domainConnectorActivity = { host, timers: new Map() };
  }

  const activity = realm.domainConnectorActivity;
  if (!activity) return false;
  const previous = activity.timers.get(operationId);
  if (!origin && previous === undefined) return false;
  clearTimeout(previous);
  activity.timers.set(
    operationId,
    window.setTimeout(
      () => {
        activity.timers.delete(operationId);
        if (activity.timers.size === 0) {
          activity.host.remove();
          delete realm.domainConnectorActivity;
        }
      },
      origin ? busyTimeoutMs : lingerMs,
    ),
  );
  return true;
}
