import type { BrowserConnectionCapabilities } from './bridge/browser-extension-bridge';
import type { BrowserConnectionProvider } from './bridge/browser-connection-providers';
import { setAutomationIndicator } from './automation-indicator';

declare const GUIDED_EXTENSION_NAME: string;

export function automationStatus() {
  return `${GUIDED_EXTENSION_NAME} is working`;
}

export type Tab = {
  id?: number;
  openerTabId?: number;
  active?: boolean;
  windowId?: number;
  url?: string;
  pendingUrl?: string;
  status?: string;
};
export type Sender = { url?: string; tab?: Tab; frameId?: number };
export type AccessAction = 'access-context' | 'access-granted';
export type AccessReply =
  | { ok: false }
  | {
      ok: true;
      context?: {
        provider: BrowserConnectionProvider;
        source: 'guided' | 'toolbar';
        needsConsent: boolean;
        originPattern?: string;
      };
    };
type ExtensionStorage = {
  get<T>(key: string | null): Promise<Record<string, T | undefined>>;
  set(value: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
};
type WorkerChrome = {
  action: { onClicked: { addListener(listener: (tab: Tab) => void): void } };
  contextMenus: {
    create(options: {
      id: string;
      title: string;
      contexts: ['link'];
      targetUrlPatterns: string[];
    }): void;
    onClicked: {
      addListener(
        listener: (
          info: {
            menuItemId: number | string;
            linkUrl?: string;
          },
          tab?: Tab,
        ) => void,
      ): void;
    };
  };
  tabs: {
    create(options: {
      url: string;
      openerTabId?: number;
      active?: boolean;
    }): Promise<Tab>;
    update(
      id: number,
      options: { active?: boolean; url?: string },
    ): Promise<Tab>;
    get(id: number): Promise<Tab>;
    onUpdated: {
      addListener(
        listener: (
          id: number,
          change: Pick<Tab, 'status' | 'url'>,
          tab: Tab,
        ) => void,
      ): void;
    };
    onRemoved: { addListener(listener: (id: number) => void): void };
  };
  windows: {
    get(id: number): Promise<{ focused: boolean }>;
    update(id: number, options: { focused: true }): Promise<unknown>;
  };
  permissions: {
    contains(options: { origins: string[] }): Promise<boolean>;
    request(options: { origins: string[] }): Promise<boolean>;
  };
  runtime: {
    id: string;
    getURL(path: string): string;
    onInstalled: {
      addListener(listener: (details: { reason: string }) => void): void;
    };
    sendMessage(action: AccessAction): Promise<AccessReply | undefined>;
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: Sender,
          respond: (reply: AccessReply) => void,
        ) => boolean | undefined,
      ): void;
    };
    onMessageExternal: {
      addListener(
        listener: (
          message: unknown,
          sender: Sender,
          sendResponse: (
            reply:
              | BrowserConnectionCapabilities
              | { ok: boolean; reason?: string },
          ) => void,
        ) => boolean | undefined,
      ): void;
    };
  };
  storage: {
    local: ExtensionStorage;
    session: ExtensionStorage;
  };
  scripting: {
    executeScript<T, A extends unknown[]>(injection: {
      target: { tabId: number } & (
        | { frameIds: [0] }
        | { documentIds: [string] }
      );
      world: 'ISOLATED';
      func: (...args: A) => T | Promise<T>;
      args: A;
    }): Promise<Array<{ documentId: string; result?: T }>>;
  };
};

export const chrome = (
  globalThis as typeof globalThis & { chrome: WorkerChrome }
).chrome;

export function setGuidedIndicator(
  tabId: number,
  operationId: string,
  progress?: {
    origin: string;
    label: string;
    expiresAt: number;
    actionLabel?: string;
  },
) {
  return chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    world: 'ISOLATED',
    func: setAutomationIndicator,
    args: progress
      ? [operationId, progress.origin, progress.label, progress]
      : [operationId],
  });
}

export async function runDashboardScript<T, Args extends unknown[]>(
  tabId: number,
  origin: string,
  func: (...args: Args) => Promise<T>,
  ...args: Args
) {
  const operationId = crypto.randomUUID();
  const [document] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    world: 'ISOLATED',
    func: setAutomationIndicator,
    args: [operationId, origin, automationStatus()],
  });
  if (!document?.result) return;

  const target = { tabId, documentIds: [document.documentId] as [string] };
  try {
    const [frame] = await chrome.scripting.executeScript({
      target,
      world: 'ISOLATED',
      func,
      args,
    });
    return frame?.result;
  } finally {
    await chrome.scripting
      .executeScript({
        target,
        world: 'ISOLATED',
        func: setAutomationIndicator,
        args: [operationId],
      })
      .catch(() => {
        // The original document may already have navigated or closed.
      });
  }
}
