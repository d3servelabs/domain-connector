export type AutomationProgress = {
  origin: string;
  label: string;
  expiresAt?: number;
  actionLabel?: string;
};

// Chrome serializes injected functions without their module scope.
export function setAutomationIndicator(
  operationId: string,
  progress?: AutomationProgress,
) {
  type Entry = {
    progress: AutomationProgress;
    timer: number;
  };
  const realm = globalThis as typeof globalThis & {
    chrome: { runtime: { sendMessage(message: unknown): Promise<unknown> } };
    domainConnectorActivity?: {
      host: HTMLElement;
      status: HTMLElement;
      action: HTMLButtonElement;
      operations: Map<string, Entry>;
    };
  };
  if (progress && (location.origin !== progress.origin || !document.body))
    return false;

  if (progress && !realm.domainConnectorActivity) {
    const host = document.createElement('div');
    host.dataset.testid = 'extension.automation.indicator';
    host.style.cssText =
      'all: initial; position: fixed; inset-block-end: 16px; inset-inline-end: 16px; max-inline-size: calc(100dvw - 32px); z-index: 2147483647; pointer-events: none;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const styles = document.createElement('style');
    styles.textContent = `
      .badge {
        box-sizing: border-box; display: inline-flex; align-items: center;
        gap: 8px; max-inline-size: 100%; min-block-size: 32px;
        padding: 6px 12px; border: 1px solid oklch(100% 0 none / 16%); border-radius: 999px;
        background: oklch(23% 0 none); color: oklch(96% 0 none);
        box-shadow: 0 2px 6px oklch(0% 0 none / 18%);
        font: 500 13px/1.4 system-ui, sans-serif; overflow-wrap: anywhere;
      }
      .progress::before {
        content: ''; box-sizing: border-box; flex: none;
        inline-size: 1em; block-size: 1em;
        border: 1.5px solid oklch(75.85% 0.1804 155.5 / 28%);
        border-inline-start-color: oklch(75.85% 0.1804 155.5); border-radius: 50%;
      }
      @media (prefers-reduced-motion: no-preference) {
        .progress::before { animation: spin 850ms linear infinite; }
      }
      @keyframes spin { to { transform: rotate(1turn); } }
      .announcer {
        position: absolute; inline-size: 1px; block-size: 1px;
        overflow: clip; clip-path: inset(50%);
      }
      [hidden] { display: none; }
      button {
        pointer-events: auto; cursor: pointer;
      }
      button::after {
        content: ''; inline-size: 0.4em; block-size: 0.4em; margin-inline-end: 2px;
        border-block-start: 1.5px solid currentColor; border-inline-end: 1.5px solid currentColor;
        rotate: 45deg;
      }
      button:dir(rtl)::after { rotate: -45deg; }
      button:focus-visible { outline: 2px solid oklch(58% 0.14 155.5); outline-offset: 2px; }
      @media (hover: hover) and (pointer: fine) {
        button.badge:hover { background: oklch(30% 0 none); }
      }
      button.badge:active { background: oklch(36% 0 none); }
      @media (pointer: coarse) { button.badge { min-block-size: 44px; } }
    `;
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'badge';
    action.hidden = true;
    shadow.append(styles, status, action);
    document.body.append(host);
    realm.domainConnectorActivity = {
      host,
      status,
      action,
      operations: new Map(),
    };
  }

  const activity = realm.domainConnectorActivity;
  if (!activity) return false;

  const render = () => {
    const entries = [...activity.operations.entries()];
    const current =
      entries.find(([, entry]) => entry.progress.expiresAt !== undefined) ??
      entries.at(-1);
    if (!current) {
      activity.host.remove();
      delete realm.domainConnectorActivity;
      return;
    }
    const [id, entry] = current;
    const { label, actionLabel = '' } = entry.progress;
    activity.status.className = actionLabel ? 'announcer' : 'badge progress';
    if (activity.status.textContent !== label)
      activity.status.textContent = label;
    activity.action.hidden = !actionLabel;
    if (activity.action.textContent !== actionLabel)
      activity.action.textContent = actionLabel;
    activity.action.onclick = actionLabel
      ? (event) => {
          if (event.isTrusted)
            void realm.chrome.runtime
              .sendMessage({ action: 'open-guided-review', launchId: id })
              .catch(() => {});
        }
      : null;
  };
  const remove = () => {
    activity.operations.delete(operationId);
    render();
  };
  const previous = activity.operations.get(operationId);
  const current = progress ?? previous?.progress;
  if (!current) return false;
  clearTimeout(previous?.timer);
  if (!progress && current.expiresAt !== undefined) {
    remove();
    return true;
  }
  const timeout =
    current.expiresAt !== undefined
      ? Math.max(0, current.expiresAt - Date.now())
      : progress
        ? 60_000
        : 900;
  activity.operations.set(operationId, {
    progress: current,
    timer: window.setTimeout(remove, timeout),
  });
  render();
  return true;
}
