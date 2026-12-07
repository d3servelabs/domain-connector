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
      'all: initial; position: fixed; inset: auto 16px 16px auto; z-index: 2147483647; pointer-events: none;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    status.style.cssText =
      'display: block; padding: 8px 12px; border: 1px solid #fff; border-radius: 8px; background: #262626; color: #fff; font: 600 14px/1.5 system-ui, sans-serif;';
    shadow.append(status);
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
