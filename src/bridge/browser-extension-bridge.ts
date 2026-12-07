import type { VercelHostname } from './browser-connection/vercel';
import {
  type BrowserConnectionProvider,
  isBrowserConnectionProvider,
} from './browser-connection-providers';

export const browserConnectionBridgeVersion = 1;
export const defaultBrowserConnectionBasePath = '/domains/connect';
export const defaultBrowserConnectionHomePath = '/domains';
export const browserConnectionStartPath = browserConnectionLauncherPath(
  defaultBrowserConnectionBasePath,
);

export function browserConnectionLauncherPath<BasePath extends string>(
  basePath: BasePath,
): `${BasePath}/start` {
  return `${basePath}/start`;
}

export function browserConnectionReviewPath<
  Provider extends BrowserConnectionProvider,
  BasePath extends string,
>(provider: Provider, basePath: BasePath): `${BasePath}/${Provider}`;
export function browserConnectionReviewPath<
  Provider extends BrowserConnectionProvider,
>(provider: Provider): `${typeof defaultBrowserConnectionBasePath}/${Provider}`;
export function browserConnectionReviewPath(
  provider: BrowserConnectionProvider,
  basePath: string = defaultBrowserConnectionBasePath,
) {
  return `${basePath}/${provider}`;
}

export function isBrowserConnectionPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('/')) return false;
  return (
    value === '/' ||
    value
      .slice(1)
      .split('/')
      .every((segment) => segment.length > 0 && !/[^a-zA-Z0-9_-]/.test(segment))
  );
}

export const browserConnectionCapabilitiesCommand = {
  action: 'capabilities',
  version: browserConnectionBridgeVersion,
} as const;

export type BrowserConnectionCapabilities = {
  ok: true;
  providers: readonly BrowserConnectionProvider[];
  hostnameProviders?: readonly BrowserConnectionProvider[];
  apexProviders?: readonly BrowserConnectionProvider[];
};

export type BrowserBridgeFailure = {
  ok: false;
  reason: 'expired' | 'wrong-tab' | 'busy' | 'interrupted';
};

export type BrowserConnectionStartInput = {
  zoneName: string;
  deferReviewFocus?: true;
} & (
  | {
      provider: 'vercel';
      website: Omit<VercelHostname, 'zoneName'> & { zoneName?: string };
    }
  | {
      provider: Exclude<BrowserConnectionProvider, 'vercel'>;
      hostname?: string;
    }
);

export type BrowserConnectionStartCommand = BrowserConnectionStartInput & {
  action: 'start';
  version: typeof browserConnectionBridgeVersion;
};

export type BrowserConnectionStartReply =
  | { ok: true; launchId: string }
  | BrowserBridgeFailure;

export type BrowserConnectionLaunchCommand = {
  action: 'launch-status' | 'cancel-launch' | 'focus-launch';
  version: typeof browserConnectionBridgeVersion;
  launchId: string;
};

export type BrowserConnectionLaunchReply =
  | { ok: true; reviewPath: string; needsProviderInput?: never }
  | { ok: true; reviewPath?: never; needsProviderInput?: true }
  | BrowserBridgeFailure;

export type BrowserConnectionReviewHandoffCommand = {
  action: 'review-handoff';
  outcome: 'ready' | 'provider-input' | 'failed';
};

export type BrowserConnectionReviewContext = {
  extension: string;
  attemptId: string;
  providerTabId: number;
};

const extensionIdPattern = /^[a-p]{32}$/;
const attemptIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isAttemptId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 36 &&
    attemptIdPattern.test(value)
  );
}

function isProviderTabId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isMessage(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function formatBrowserConnectionReviewFragment({
  extension,
  attemptId,
  providerTabId,
}: BrowserConnectionReviewContext) {
  return new URLSearchParams({
    extension,
    attempt: attemptId,
    providerTab: String(providerTabId),
  }).toString();
}

export function parseBrowserConnectionReviewFragment(
  hash: string,
): BrowserConnectionReviewContext | null {
  const params = new URLSearchParams(
    hash.startsWith('#') ? hash.slice(1) : hash,
  );
  const keys = ['extension', 'attempt', 'providerTab'] as const;
  if (keys.some((key) => params.getAll(key).length !== 1)) return null;
  const extension = params.get('extension');
  const attemptId = params.get('attempt');
  const providerTab = params.get('providerTab');
  const providerTabId = Number(providerTab);
  return extension &&
    extension.length === 32 &&
    extensionIdPattern.test(extension) &&
    isAttemptId(attemptId) &&
    providerTab === String(providerTabId) &&
    isProviderTabId(providerTabId)
    ? { extension, attemptId, providerTabId }
    : null;
}

export function parseBrowserConnectionReviewPath<Path extends string>(
  value: string,
  expectedPath: Path,
  expected: Pick<BrowserConnectionReviewContext, 'extension' | 'attemptId'>,
): `${Path}#${string}` | null {
  if (!value.startsWith(`${expectedPath}#`)) return null;
  const launch = parseBrowserConnectionReviewFragment(
    value.slice(expectedPath.length),
  );
  return launch?.extension === expected.extension &&
    launch.attemptId === expected.attemptId
    ? `${expectedPath}#${formatBrowserConnectionReviewFragment(launch)}`
    : null;
}

export function parseBrowserConnectionCapabilities(
  value: unknown,
): BrowserConnectionCapabilities | null {
  if (!isMessage(value) || value.ok !== true) return null;
  const { providers, hostnameProviders, apexProviders } = value;
  if (
    !isStringList(providers) ||
    (hostnameProviders !== undefined && !isStringList(hostnameProviders)) ||
    (apexProviders !== undefined && !isStringList(apexProviders))
  )
    return null;
  const knownProviders = providers.filter(isBrowserConnectionProvider);
  const knownHostnameProviders = hostnameProviders
    ?.filter(isBrowserConnectionProvider)
    .filter((provider) => knownProviders.includes(provider));
  const knownApexProviders = apexProviders
    ?.filter(isBrowserConnectionProvider)
    .filter((provider) => knownHostnameProviders?.includes(provider));
  return {
    ok: true,
    providers: knownProviders,
    ...(knownHostnameProviders && {
      hostnameProviders: knownHostnameProviders,
    }),
    ...(knownApexProviders && { apexProviders: knownApexProviders }),
  };
}

function isStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

export function isBrowserConnectionCapabilitiesCommand(
  value: unknown,
): value is typeof browserConnectionCapabilitiesCommand {
  return (
    isMessage(value) &&
    value.action === browserConnectionCapabilitiesCommand.action &&
    value.version === browserConnectionBridgeVersion
  );
}

export function parseBrowserBridgeFailure(
  value: unknown,
): BrowserBridgeFailure | null {
  if (!isMessage(value) || value.ok !== false) return null;
  const { reason } = value;
  return reason === 'expired' ||
    reason === 'wrong-tab' ||
    reason === 'busy' ||
    reason === 'interrupted'
    ? { ok: false, reason }
    : null;
}

export function parseBrowserConnectionStartReply(
  value: unknown,
): BrowserConnectionStartReply | null {
  return isMessage(value) && value.ok === true && isAttemptId(value.launchId)
    ? { ok: true, launchId: value.launchId }
    : parseBrowserBridgeFailure(value);
}

export function parseBrowserConnectionLaunchCommand(
  value: unknown,
): BrowserConnectionLaunchCommand | null {
  if (!isMessage(value) || value.version !== browserConnectionBridgeVersion)
    return null;
  const { action, launchId } = value;
  return (action === 'launch-status' ||
    action === 'cancel-launch' ||
    action === 'focus-launch') &&
    isAttemptId(launchId)
    ? { action, launchId, version: browserConnectionBridgeVersion }
    : null;
}

export function parseBrowserConnectionLaunchReply(
  value: unknown,
): BrowserConnectionLaunchReply | null {
  if (!isMessage(value) || value.ok !== true)
    return parseBrowserBridgeFailure(value);
  const { reviewPath, needsProviderInput } = value;
  if (reviewPath !== undefined)
    return typeof reviewPath === 'string' &&
      reviewPath.length > 0 &&
      needsProviderInput === undefined
      ? { ok: true, reviewPath }
      : null;
  if (needsProviderInput === true) return { ok: true, needsProviderInput };
  return needsProviderInput === undefined ? { ok: true } : null;
}

export function parseBrowserConnectionReviewCommand(value: unknown) {
  if (!isMessage(value) || value.version !== browserConnectionBridgeVersion)
    return null;
  const { action, attemptId, providerTabId } = value;
  return typeof action === 'string' &&
    action.length > 0 &&
    isAttemptId(attemptId) &&
    isProviderTabId(providerTabId)
    ? { attemptId, providerTabId, value }
    : null;
}

export type * from './browser-connection/resend';
export type * from './browser-connection/render';
export type * from './browser-connection/vercel';
