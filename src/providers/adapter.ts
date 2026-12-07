import type { BrowserConnectionProvider } from '../bridge/browser-connection-providers';

export type ReviewAttempt = {
  id: string;
  reviewTabId: number;
  expiresAt: number;
  zoneName?: string;
  guided?: true;
};

export type ProviderAttempt = ReviewAttempt & {
  provider: BrowserConnectionProvider;
  resourceId?: string;
  completed?: true;
};

export type ReviewContext = {
  tabId: number;
  save(attempt: ProviderAttempt): Promise<void>;
  isCurrent(): Promise<boolean>;
};

export type ProviderAdapter = {
  supportsHostnameStart?: true;
  supportsApexStart?: true;
  parseStart(value: Record<string, unknown>, zoneName: string): object | null;
  bind(
    url: URL,
    review: ReviewAttempt,
    options?: object,
    prior?: ProviderAttempt,
  ): ProviderAttempt | undefined;
  targetUrl?(
    url: URL,
    tabId: number,
    options?: object,
  ): Promise<URL | undefined>;
  ready?(tabId: number, attempt: ProviderAttempt): Promise<boolean>;
  prepare?(
    tabId: number,
    attempt: ProviderAttempt,
  ): Promise<DomainPreparation | undefined>;
  matches(url: URL, attempt: ProviderAttempt): boolean;
  review(
    context: ReviewContext,
    attempt: ProviderAttempt,
    value: Record<string, unknown>,
  ): Promise<{ ok: boolean }>;
};

export type DomainPreparation =
  | 'waiting'
  | 'submitted'
  | 'blocked'
  | 'prefilled';

export function parseStartHostname(
  { hostname }: Record<string, unknown>,
  zoneName: string,
): { hostname?: string } | null {
  if (hostname === undefined) return {};
  return isHostname(hostname) &&
    (hostname === zoneName || hostname.endsWith(`.${zoneName}`))
    ? { hostname }
    : null;
}

export function isHostname(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 253 &&
    value.includes('.') &&
    value.split('.').every((part) => label.test(part)) &&
    !/^\d+(?:\.\d+)+$/.test(value)
  );
}

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
