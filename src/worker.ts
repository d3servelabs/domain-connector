import './domain-connect-menu';
import {
  type BrowserConnectionLaunchCommand,
  type BrowserConnectionCapabilities,
  type BrowserConnectionLaunchReply,
  type BrowserConnectionStartReply,
  browserConnectionBridgeVersion,
  browserConnectionLauncherPath,
  browserConnectionReviewPath,
  formatBrowserConnectionReviewFragment,
  isBrowserConnectionCapabilitiesCommand,
  parseBrowserConnectionLaunchCommand,
  parseBrowserConnectionReviewCommand,
  type BrowserConnectionReviewHandoffCommand,
} from './bridge/browser-extension-bridge';
import {
  browserConnectionProviders,
  type BrowserConnectionProvider,
  isBrowserConnectionProvider,
} from './bridge/browser-connection-providers';
import {
  type AccessAction,
  type AccessReply,
  automationStatus,
  chrome,
  setGuidedIndicator,
  type Sender,
  type Tab,
} from './browser';
import {
  isHostname,
  type ProviderAdapter,
  type ProviderAttempt,
} from './providers/adapter';
import { hostedWebsite } from './providers/hosted-sites';
import { resendAdapter } from './providers/resend/adapter';
import { renderAdapter } from './providers/render/adapter';
import { vercelAdapter } from './providers/vercel/adapter';

declare const DNS_PROVIDER_ORIGIN: string;
declare const GUIDED_REVIEW_BASE_PATH: string;
declare const GUIDED_HOME_PATH: string;
declare const GUIDED_APPS: BrowserConnectionProvider[];
declare const PROVIDER_ORIGINS: Record<BrowserConnectionProvider, string>;

const startPath = browserConnectionLauncherPath(GUIDED_REVIEW_BASE_PATH);
const reviewPathFor = (provider: BrowserConnectionProvider) =>
  browserConnectionReviewPath(provider, GUIDED_REVIEW_BASE_PATH);

const adapters = {
  render: renderAdapter(PROVIDER_ORIGINS.render),
  resend: resendAdapter(PROVIDER_ORIGINS.resend),
  vercel: vercelAdapter(PROVIDER_ORIGINS.vercel),
  netlify: hostedWebsite('netlify', PROVIDER_ORIGINS.netlify),
  'github-pages': hostedWebsite(
    'github-pages',
    PROVIDER_ORIGINS['github-pages'],
  ),
  'cloudflare-pages': hostedWebsite(
    'cloudflare-pages',
    PROVIDER_ORIGINS['cloudflare-pages'],
  ),
  'gitlab-pages': hostedWebsite(
    'gitlab-pages',
    PROVIDER_ORIGINS['gitlab-pages'],
  ),
} satisfies Record<BrowserConnectionProvider, ProviderAdapter>;

const providersByOrigin = new Map(
  GUIDED_APPS.map((id) => [PROVIDER_ORIGINS[id], id]),
);
const providersByReviewPath = new Map<string, BrowserConnectionProvider>(
  GUIDED_APPS.map((id) => [reviewPathFor(id), id]),
);

type StartRequest = {
  provider: BrowserConnectionProvider;
  zoneName: string;
  options: object;
  deferReviewFocus?: true;
};

type LaunchRef = { id: string; providerTabId: number };

type StartIntent = StartRequest &
  LaunchRef & {
    openerTabId: number;
    expiresAt: number;
    needsAccess: boolean;
    reviewPath?: string;
    handoffOutcome?: BrowserConnectionReviewHandoffCommand['outcome'] | 'done';
    preparation?: { resourceId: string; needsInput?: true };
  };

type ToolbarIntent = {
  provider: BrowserConnectionProvider;
  accessTabId: number;
  expiresAt: number;
};

const busy = new Set<number>();
const keyFor = (id: number) => `browser-connection:${id}`;
const launchKeyFor = (id: number) => `browser-connection-launch:${id}`;
const openerKeyFor = (id: number) => `browser-connection-opener:${id}`;
const toolbarKeyFor = (id: number) => `browser-connection-toolbar:${id}`;
const dashboardConsentKey = 'browser-connection-dashboard-consent-v1';
const attemptLifetimeMs = 30 * 60 * 1000;
const providerHandoffMs = 15_000;

function canPrepare(
  preparation: StartIntent['preparation'],
  resourceId: string,
) {
  return (
    !preparation ||
    (preparation.needsInput && preparation.resourceId !== resourceId)
  );
}

async function readSession<T>(key: string) {
  return (await chrome.storage.session.get<T>(key))[key];
}

async function hasDashboardConsent() {
  const consent = await chrome.storage.local.get<boolean>(dashboardConsentKey);
  return consent[dashboardConsentKey] === true;
}

function committedTabUrl(tab: Tab) {
  if (!tab.pendingUrl || tab.pendingUrl === tab.url) return tab.url;
}

function providerOrigin(provider: BrowserConnectionProvider): string {
  return PROVIDER_ORIGINS[provider];
}

function providerPermission(provider: BrowserConnectionProvider): string {
  const { protocol, hostname } = new URL(providerOrigin(provider));
  return `${protocol}//${hostname}/*`;
}

function hasProviderPermission(provider: BrowserConnectionProvider) {
  return chrome.permissions.contains({
    origins: [providerPermission(provider)],
  });
}

function tabLaunchPage(intent: StartIntent) {
  return intent.needsAccess
    ? chrome.runtime.getURL('connect.html')
    : new URL(
        browserConnectionProviders[intent.provider].dashboardPath,
        providerOrigin(intent.provider),
      ).href;
}

function getDnsProviderPath(sender: Sender): string | undefined {
  if (sender.frameId !== 0 || sender.tab?.id === undefined || !sender.url)
    return;
  const documentUrl = new URL(sender.url);
  if (documentUrl.origin !== DNS_PROVIDER_ORIGIN) return;
  // Chrome keeps the document URL across History API navigation.
  const currentUrl = sender.tab.url ? new URL(sender.tab.url) : documentUrl;
  return currentUrl.origin === DNS_PROVIDER_ORIGIN
    ? currentUrl.pathname
    : undefined;
}

function parseStart(value: unknown): StartRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const message = value as Record<string, unknown>;
  const { action, version, provider, zoneName } = message;
  if (
    action !== 'start' ||
    version !== browserConnectionBridgeVersion ||
    !isBrowserConnectionProvider(provider) ||
    !GUIDED_APPS.includes(provider) ||
    !isHostname(zoneName)
  )
    return null;
  const options = adapters[provider].parseStart(message, zoneName);
  return options
    ? {
        provider,
        zoneName,
        options,
        ...(message.deferReviewFocus === true && { deferReviewFocus: true }),
      }
    : null;
}

function getLaunchRef(openerTabId: number) {
  return readSession<LaunchRef>(openerKeyFor(openerTabId));
}

async function getLaunch(providerTabId: number) {
  const launch = await readSession<StartIntent>(launchKeyFor(providerTabId));
  if (!launch) return;
  const linked = await getLaunchRef(launch.openerTabId);
  if (linked?.id === launch.id && linked.providerTabId === providerTabId)
    return launch;
}

function providerPage(launch: StartIntent, tab: Tab) {
  const href = committedTabUrl(tab);
  if (!href) return;
  const url = new URL(href);
  if (url.origin !== providerOrigin(launch.provider)) return;
  return url;
}

function matchesGuidedProject(
  launch: StartIntent,
  url: URL,
  attempt: ProviderAttempt | undefined,
) {
  // The provider may open its add-domain dialog with a query parameter.
  return (
    attempt?.id === launch.id &&
    adapters[launch.provider].matches(
      new URL(url.pathname, url.origin),
      attempt,
    )
  );
}

async function showGuidedProgress(providerTabId: number) {
  const launch = await getLaunch(providerTabId);
  if (!launch?.deferReviewFocus || !launch.reviewPath) return;
  const [tab, attempt] = await Promise.all([
    chrome.tabs.get(providerTabId),
    readSession<ProviderAttempt>(keyFor(providerTabId)),
  ]);
  const url = providerPage(launch, tab);
  if (!url || tab.status !== 'complete') return;
  const { id, expiresAt, handoffOutcome } = launch;
  const latest = await getLaunch(providerTabId);
  if (latest?.id !== id || latest.handoffOutcome !== handoffOutcome) return;
  if (
    handoffOutcome === 'done' ||
    expiresAt <= Date.now() ||
    (handoffOutcome !== 'provider-input' &&
      !matchesGuidedProject(launch, url, attempt))
  ) {
    await setGuidedIndicator(providerTabId, id);
    return;
  }
  const provider = browserConnectionProviders[launch.provider].name;
  const copy =
    handoffOutcome === 'ready'
      ? { label: 'DNS review is ready', actionLabel: 'Review DNS' }
      : handoffOutcome === 'provider-input'
        ? {
            label: `Finish setup in ${provider}`,
            actionLabel: 'Resume setup',
          }
        : handoffOutcome === 'failed'
          ? { label: 'Setup needs attention', actionLabel: 'Check setup' }
          : { label: automationStatus() };
  await setGuidedIndicator(providerTabId, id, {
    origin: url.origin,
    expiresAt,
    ...copy,
  });
}

async function focusGuidedReview(launch: StartIntent, automatic: boolean) {
  const opener = await chrome.tabs.get(launch.openerTabId);
  if (opener.windowId === undefined) return false;
  if (automatic && !(await chrome.windows.get(opener.windowId)).focused)
    return false;
  const [latest, attempt] = await Promise.all([
    getLaunch(launch.providerTabId),
    readSession<ProviderAttempt>(keyFor(launch.providerTabId)),
  ]);
  const provider = await chrome.tabs.get(launch.providerTabId);
  const url = providerPage(launch, provider);
  if (latest?.id !== launch.id || latest.expiresAt <= Date.now() || !url)
    return false;
  if (
    latest.handoffOutcome !== 'provider-input' &&
    !matchesGuidedProject(latest, url, attempt)
  )
    return false;
  if (automatic && (!provider.active || provider.windowId !== opener.windowId))
    return false;
  await chrome.tabs.update(launch.openerTabId, { active: true });
  if (!automatic && provider.windowId !== opener.windowId)
    await chrome.windows.update(opener.windowId, { focused: true });
  return true;
}

async function completeReviewHandoff(launch: StartIntent, outcome: unknown) {
  if (
    outcome !== 'ready' &&
    outcome !== 'provider-input' &&
    outcome !== 'failed'
  )
    return { ok: false };
  if (!launch.deferReviewFocus || !launch.reviewPath) return { ok: false };
  if (launch.handoffOutcome === outcome || launch.handoffOutcome === 'done')
    return { ok: true };
  const { id, providerTabId } = launch;
  await chrome.storage.session.set({
    [launchKeyFor(providerTabId)]: { ...launch, handoffOutcome: outcome },
  });
  const focused =
    outcome !== 'provider-input' &&
    (await focusGuidedReview(launch, true).catch(() => false));
  if (focused) {
    await setGuidedIndicator(providerTabId, id).catch(() => {});
  } else {
    await showGuidedProgress(providerTabId).catch(() => {});
  }
  return { ok: true };
}

async function openProvider(
  request: StartRequest,
  openerTabId: number,
): Promise<BrowserConnectionStartReply> {
  if (busy.has(openerTabId)) return { ok: false, reason: 'busy' };
  busy.add(openerTabId);
  try {
    const { provider } = request;
    const previous = await getLaunchRef(openerTabId);
    const [granted, consented] = await Promise.all([
      hasProviderPermission(provider),
      hasDashboardConsent(),
    ]);
    const { id: providerTabId } = await chrome.tabs.create({
      url: 'about:blank',
      openerTabId,
      active: false,
    });
    if (providerTabId === undefined)
      return { ok: false, reason: 'interrupted' };
    const ref = { id: crypto.randomUUID(), providerTabId };
    const intent: StartIntent = {
      ...ref,
      openerTabId,
      ...request,
      expiresAt: Date.now() + attemptLifetimeMs,
      needsAccess: !granted || !consented,
    };
    await chrome.storage.session.set({
      [openerKeyFor(openerTabId)]: ref,
      [launchKeyFor(providerTabId)]: intent,
    });
    if (previous) await discardLaunch(previous);
    await chrome.tabs.update(providerTabId, {
      active: true,
      url: tabLaunchPage(intent),
    });
    return { ok: true, launchId: ref.id };
  } finally {
    busy.delete(openerTabId);
  }
}

type BrowserRequest = {
  provider: BrowserConnectionProvider;
  attemptId: string;
  providerTabId: number;
  value: Record<string, unknown>;
};

function reviewUrl(
  provider: BrowserConnectionProvider,
  attempt: ProviderAttempt,
  providerTabId: number,
) {
  const url = new URL(reviewPathFor(provider), DNS_PROVIDER_ORIGIN);
  url.hash = formatBrowserConnectionReviewFragment({
    extension: chrome.runtime.id,
    attemptId: attempt.id,
    providerTabId,
  });
  return url;
}

async function continueLaunch(providerTabId: number, openerTabId?: number) {
  const launch = await getLaunch(providerTabId);
  if (
    !launch ||
    launch.expiresAt <= Date.now() ||
    launch.needsAccess ||
    !(await hasDashboardConsent())
  )
    return;
  if (launch.reviewPath) {
    if (launch.deferReviewFocus) await showGuidedProgress(providerTabId);
    return;
  }
  if (busy.has(providerTabId)) return;
  busy.add(providerTabId);
  try {
    const tab = await chrome.tabs.get(providerTabId);
    const activeUrl = committedTabUrl(tab);
    if (tab.status !== 'complete' || !activeUrl) return;
    const url = new URL(activeUrl);
    const origin = providerOrigin(launch.provider);
    if (url.origin !== origin) return;

    const adapter: ProviderAdapter = adapters[launch.provider];
    const attempt = adapter.bind(
      url,
      {
        id: launch.id,
        reviewTabId: launch.openerTabId,
        expiresAt: launch.expiresAt,
        zoneName: launch.zoneName,
        guided: true,
      },
      launch.options,
    );
    if (!attempt) {
      const destination = await adapter.targetUrl?.(
        url,
        providerTabId,
        openerTabId === launch.openerTabId ? launch.options : undefined,
      );
      if (!destination || destination.origin !== origin) return;
      const current = await getLaunch(providerTabId);
      const activeTab = await chrome.tabs.get(providerTabId);
      if (
        current?.id === launch.id &&
        !current.reviewPath &&
        committedTabUrl(activeTab) === activeUrl
      )
        await chrome.tabs.update(providerTabId, { url: destination.href });
      return;
    }

    if (
      launch.preparation &&
      !launch.preparation.needsInput &&
      launch.preparation.resourceId !== attempt.resourceId
    )
      return;
    if (
      adapter.ready &&
      !(await adapter.ready(providerTabId, attempt).catch(() => false))
    ) {
      if (
        !adapter.prepare ||
        !attempt.resourceId ||
        !canPrepare(launch.preparation, attempt.resourceId) ||
        openerTabId !== launch.openerTabId ||
        !('hostname' in launch.options)
      )
        return;
      // Prepare only while the matching start page is polling.
      // The extension does not request host access to read its opener tab.
      const current = await getLaunch(providerTabId);
      if (
        current?.id === launch.id &&
        !current.reviewPath &&
        canPrepare(current.preparation, attempt.resourceId) &&
        current.expiresAt > Date.now() &&
        committedTabUrl(await chrome.tabs.get(providerTabId)) === activeUrl
      ) {
        const key = launchKeyFor(providerTabId);
        // A form can navigate before Chrome returns its result. Only retry
        // after the runner confirms that it did not submit the form.
        await chrome.storage.session.set({
          [key]: {
            ...current,
            preparation: { resourceId: attempt.resourceId },
          },
        });
        if ((await getLaunch(providerTabId))?.id !== current.id) return;
        const outcome = await adapter
          .prepare(providerTabId, attempt)
          .catch(() => undefined);
        const latest = await getLaunch(providerTabId);
        if (latest?.id !== current.id) return;
        if (outcome === 'waiting')
          await chrome.storage.session.set({ [key]: current });
        else if (outcome === 'blocked' || outcome === 'prefilled')
          await chrome.storage.session.set({
            [key]: {
              ...latest,
              preparation: { resourceId: attempt.resourceId, needsInput: true },
            },
          });
      }
      return;
    }
    if (
      adapter.ready &&
      committedTabUrl(await chrome.tabs.get(providerTabId)) !== activeUrl
    )
      return;
    const current = await getLaunch(providerTabId);
    if (current?.id !== launch.id || current.reviewPath) return;
    const review = reviewUrl(launch.provider, attempt, providerTabId);
    await chrome.storage.session.set({
      [keyFor(providerTabId)]: attempt,
      [launchKeyFor(providerTabId)]: {
        ...launch,
        reviewPath: review.pathname + review.hash,
      },
    });
  } finally {
    busy.delete(providerTabId);
  }
  if (launch.deferReviewFocus)
    await showGuidedProgress(providerTabId).catch(() => {});
}

async function discardLaunch({ id, providerTabId }: LaunchRef) {
  const key = launchKeyFor(providerTabId);
  const launch = await readSession<StartIntent>(key);
  if (launch?.id !== id) return;
  const keys = [key];
  const attemptKey = keyFor(providerTabId);
  if ((await readSession<ProviderAttempt>(attemptKey))?.id === id)
    keys.push(attemptKey);
  await chrome.storage.session.remove(keys);
  if (launch.deferReviewFocus)
    await setGuidedIndicator(providerTabId, id).catch(() => {});
}

async function launchStatus(
  request: BrowserConnectionLaunchCommand,
  openerTabId: number,
): Promise<BrowserConnectionLaunchReply> {
  if (request.action === 'cancel-launch') {
    if (busy.has(openerTabId)) return { ok: false, reason: 'busy' };
    busy.add(openerTabId);
    try {
      const ref = await getLaunchRef(openerTabId);
      if (ref?.id === request.launchId) {
        await chrome.storage.session.remove(openerKeyFor(openerTabId));
        await discardLaunch(ref);
      }
      return { ok: true };
    } finally {
      busy.delete(openerTabId);
    }
  }
  const ref = await getLaunchRef(openerTabId);
  if (!ref || ref.id !== request.launchId)
    return { ok: false, reason: 'expired' };
  const { providerTabId } = ref;
  let launch = await getLaunch(providerTabId);
  if (!launch || launch.id !== ref.id || launch.expiresAt <= Date.now())
    return { ok: false, reason: 'expired' };
  if (request.action === 'focus-launch') {
    await chrome.tabs.update(providerTabId, { active: true });
    return { ok: true };
  }
  if (launch.needsAccess) return { ok: true };
  if (
    !(await hasDashboardConsent()) ||
    !(await hasProviderPermission(launch.provider))
  )
    return { ok: false, reason: 'interrupted' };
  if (!launch.reviewPath) {
    await continueLaunch(providerTabId, openerTabId);
    launch = await getLaunch(providerTabId);
    if (!launch || launch.id !== ref.id)
      return { ok: false, reason: 'expired' };
  }
  if (launch.reviewPath) {
    if (busy.has(providerTabId)) return { ok: true };
    const tab = await chrome.tabs.get(providerTabId);
    const activeUrl = committedTabUrl(tab);
    const current = activeUrl ? new URL(activeUrl) : undefined;
    const attempt = await readSession<ProviderAttempt>(keyFor(providerTabId));
    if (
      !current ||
      current.origin !== providerOrigin(launch.provider) ||
      attempt?.id !== ref.id ||
      attempt.provider !== launch.provider ||
      !adapters[launch.provider].matches(current, attempt)
    )
      return { ok: false, reason: 'wrong-tab' };
    if ((await getLaunch(providerTabId))?.id !== ref.id)
      return { ok: false, reason: 'expired' };
    if (!launch.deferReviewFocus)
      void chrome.tabs.update(openerTabId, { active: true }).catch(() => {});
  }
  if (launch.reviewPath) return { ok: true, reviewPath: launch.reviewPath };
  if (
    'hostname' in launch.options &&
    (launch.preparation?.needsInput ||
      launch.expiresAt - Date.now() <= attemptLifetimeMs - providerHandoffMs)
  )
    return { ok: true, needsProviderInput: true };
  return { ok: true };
}

async function openToolbarDisclosure(
  provider: BrowserConnectionProvider,
  providerTabId: number,
  activeUrl: string,
) {
  const { id } = await chrome.tabs.create({
    url: 'about:blank',
    openerTabId: providerTabId,
    active: false,
  });
  if (id === undefined) return false;
  const intent: ToolbarIntent = {
    provider,
    accessTabId: id,
    expiresAt: Date.now() + attemptLifetimeMs,
  };
  const key = toolbarKeyFor(providerTabId);
  await chrome.storage.session.set({ [key]: intent });
  const current = await chrome.tabs.get(providerTabId).catch(() => undefined);
  if (!current || committedTabUrl(current) !== activeUrl)
    await chrome.storage.session.remove(key);
  await chrome.tabs.update(id, {
    url: chrome.runtime.getURL('connect.html'),
    active: true,
  });
  return true;
}

async function start(tab: Tab, disclosure?: ToolbarIntent): Promise<boolean> {
  const url = tab.url ? new URL(tab.url) : undefined;
  const provider = url && providersByOrigin.get(url.origin);
  const providerTabId = tab.id;
  const review = new URL(
    provider ? reviewPathFor(provider) : GUIDED_HOME_PATH,
    DNS_PROVIDER_ORIGIN,
  );
  if (!provider || !url || providerTabId === undefined) {
    if (disclosure) return false;
    await chrome.tabs.create({ url: review.href });
    return true;
  }
  if (disclosure && (provider !== disclosure.provider || !committedTabUrl(tab)))
    return false;
  if (busy.has(providerTabId)) return false;
  busy.add(providerTabId);
  try {
    if (disclosure) {
      const key = toolbarKeyFor(providerTabId);
      const pending = await readSession<ToolbarIntent>(key);
      if (
        pending?.accessTabId !== disclosure.accessTabId ||
        pending.expiresAt <= Date.now()
      )
        return false;
      await chrome.storage.local.set({ [dashboardConsentKey]: true });
      await chrome.storage.session.remove(key);
    } else if (!(await hasDashboardConsent())) {
      return await openToolbarDisclosure(provider, providerTabId, url.href);
    }

    const current = await chrome.tabs.get(providerTabId);
    if (committedTabUrl(current) !== url.href) return false;
    const key = keyFor(providerTabId);
    const prior = await readSession<ProviderAttempt>(key);
    const attempt = adapters[provider].bind(
      url,
      {
        id: crypto.randomUUID(),
        reviewTabId: providerTabId,
        expiresAt: Date.now() + attemptLifetimeMs,
      },
      undefined,
      prior,
    );
    if (!attempt) {
      if (disclosure)
        await chrome.tabs.update(disclosure.accessTabId, { url: review.href });
      else await chrome.tabs.create({ url: review.href });
      return true;
    }
    const launch = await getLaunch(providerTabId);
    if (launch) await discardLaunch(launch);
    const reviewTabId =
      disclosure?.accessTabId ??
      (
        await chrome.tabs.create({
          url: 'about:blank',
          openerTabId: providerTabId,
        })
      ).id;
    if (reviewTabId === undefined) throw new Error('Review tab unavailable.');
    attempt.reviewTabId = reviewTabId;
    await chrome.storage.session.set({ [key]: attempt });
    await chrome.tabs.update(reviewTabId, {
      url: reviewUrl(provider, attempt, providerTabId).href,
    });
    return true;
  } finally {
    busy.delete(providerTabId);
  }
}

async function handle(
  request: BrowserRequest,
  reviewTabId: number,
): Promise<{ ok: boolean; reason?: string; deferReviewFocus?: true }> {
  const { providerTabId } = request;
  const { action } = request.value;
  const exclusive = action !== 'context' && action !== 'focus';
  if (exclusive) {
    if (busy.has(providerTabId)) return { ok: false, reason: 'busy' };
    busy.add(providerTabId);
  }
  try {
    const key = keyFor(providerTabId);
    const attempt = await readSession<ProviderAttempt>(key);
    if (
      !attempt ||
      attempt.id !== request.attemptId ||
      attempt.expiresAt <= Date.now()
    )
      return { ok: false, reason: 'expired' };
    if (attempt.reviewTabId !== reviewTabId)
      return { ok: false, reason: 'wrong-tab' };
    const launch = attempt.guided ? await getLaunch(providerTabId) : undefined;
    if (attempt.guided && launch?.id !== attempt.id)
      return { ok: false, reason: 'expired' };

    if (attempt.provider !== request.provider)
      return { ok: false, reason: 'wrong-tab' };
    if (!(await hasDashboardConsent()))
      return { ok: false, reason: 'interrupted' };
    if (action === 'review-handoff' && launch)
      return await completeReviewHandoff(launch, request.value.outcome);
    const result = await adapters[request.provider].review(
      {
        tabId: providerTabId,
        save: (next) => chrome.storage.session.set({ [key]: next }),
        isCurrent: async () =>
          !attempt.guided ||
          (await getLaunch(providerTabId))?.id === attempt.id,
      },
      attempt,
      request.value,
    );
    if (result.ok && launch?.deferReviewFocus) {
      if (action === 'context') return { ...result, deferReviewFocus: true };
      if (action === 'finish' && launch.handoffOutcome === 'ready') {
        const latest = await getLaunch(providerTabId);
        if (latest?.id === launch.id && latest.handoffOutcome === 'ready') {
          await chrome.storage.session.set({
            [launchKeyFor(providerTabId)]: {
              ...latest,
              handoffOutcome: 'done',
            },
          });
          await setGuidedIndicator(providerTabId, launch.id).catch(() => {});
        }
      }
    }
    return result;
  } catch {
    return { ok: false, reason: 'interrupted' };
  } finally {
    if (exclusive) busy.delete(providerTabId);
  }
}

async function resumeLaunch(
  launch: StartIntent,
  providerTabId: number,
): Promise<AccessReply> {
  await chrome.storage.local.set({ [dashboardConsentKey]: true });
  if ((await getLaunch(providerTabId))?.id !== launch.id) return { ok: false };
  const key = launchKeyFor(providerTabId);
  const next = { ...launch, needsAccess: false };
  await chrome.storage.session.set({ [key]: next });
  try {
    await chrome.tabs.update(providerTabId, { url: tabLaunchPage(next) });
  } catch (error) {
    if ((await getLaunch(providerTabId))?.id === launch.id)
      await chrome.storage.session.set({ [key]: launch });
    throw error;
  }
  return { ok: true };
}

async function handleAccess(
  action: AccessAction,
  accessTabId: number,
  openerTabId?: number,
): Promise<AccessReply> {
  const granting = action === 'access-granted';
  if (granting) {
    if (busy.has(accessTabId)) return { ok: false };
    busy.add(accessTabId);
  }
  try {
    const launch = await getLaunch(accessTabId);
    const toolbar =
      !launch && openerTabId !== undefined
        ? await readSession<ToolbarIntent>(toolbarKeyFor(openerTabId))
        : undefined;
    const intent = launch ?? toolbar;
    if (
      !intent ||
      launch?.needsAccess === false ||
      (toolbar && toolbar.accessTabId !== accessTabId) ||
      intent.expiresAt <= Date.now()
    )
      return { ok: false };

    const originPattern =
      launch && !(await hasProviderPermission(launch.provider))
        ? providerPermission(launch.provider)
        : undefined;
    if (!granting)
      return {
        ok: true,
        context: {
          provider: intent.provider,
          source: launch ? 'guided' : 'toolbar',
          needsConsent: !(await hasDashboardConsent()),
          originPattern,
        },
      };
    if (originPattern) return { ok: false };

    if (launch) return await resumeLaunch(launch, accessTabId);
    if (!toolbar || openerTabId === undefined) return { ok: false };
    const source = await chrome.tabs.get(openerTabId);
    return { ok: await start(source, toolbar) };
  } finally {
    if (granting) busy.delete(accessTabId);
  }
}

chrome.action.onClicked.addListener((tab) => {
  void start(tab).catch((error: unknown) => {
    console.error('Could not open the DNS provider connection page.', error);
  });
});

chrome.tabs.onUpdated.addListener((providerTabId, change, tab) => {
  if (change.url)
    void chrome.storage.session
      .remove(toolbarKeyFor(providerTabId))
      .catch(() => {
        // Closing the source tab also removes its pending disclosure.
      });
  if ((!change.url && change.status !== 'complete') || !tab.url) return;
  const origin = new URL(tab.url).origin;
  if (providersByOrigin.has(origin))
    void continueLaunch(providerTabId).catch(() => {
      // The launcher retries transient navigation errors while it is open.
    });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const ref = await getLaunchRef(tabId);
    await chrome.storage.session.remove([
      openerKeyFor(tabId),
      launchKeyFor(tabId),
      keyFor(tabId),
      toolbarKeyFor(tabId),
    ]);
    if (ref) await discardLaunch(ref);
  })().catch(() => {});
});

async function openGuidedReview(message: unknown, sender: Sender) {
  const tabId = sender.tab?.id;
  if (
    tabId === undefined ||
    sender.frameId !== 0 ||
    !sender.url ||
    !message ||
    typeof message !== 'object' ||
    !('launchId' in message) ||
    typeof message.launchId !== 'string'
  )
    return { ok: false };
  const launch = await getLaunch(tabId);
  if (
    !launch?.deferReviewFocus ||
    !launch.reviewPath ||
    launch.id !== message.launchId ||
    new URL(sender.url).origin !== providerOrigin(launch.provider) ||
    !(await hasDashboardConsent())
  )
    return { ok: false };
  return { ok: await focusGuidedReview(launch, false) };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    message &&
    typeof message === 'object' &&
    'action' in message &&
    message.action === 'open-guided-review'
  ) {
    void openGuidedReview(message, sender).then(respond, () =>
      respond({ ok: false }),
    );
    return true;
  }
  const accessTabId = sender.tab?.id;
  if (
    accessTabId === undefined ||
    sender.frameId !== 0 ||
    sender.url !== chrome.runtime.getURL('connect.html') ||
    (message !== 'access-context' && message !== 'access-granted')
  )
    return;
  void handleAccess(message, accessTabId, sender.tab?.openerTabId).then(
    respond,
    () => {
      respond({ ok: false });
    },
  );
  return true;
});

chrome.runtime.onMessageExternal.addListener((value, sender, respond) => {
  const path = getDnsProviderPath(sender);
  const reviewTabId = sender.tab?.id;
  if (!path || reviewTabId === undefined) return;
  if (path === startPath && isBrowserConnectionCapabilitiesCommand(value)) {
    respond({
      ok: true,
      providers: GUIDED_APPS,
      hostnameProviders: GUIDED_APPS.filter(
        (provider) => adapters[provider].supportsHostnameStart,
      ),
      apexProviders: GUIDED_APPS.filter(
        (provider) => adapters[provider].supportsApexStart,
      ),
    } satisfies BrowserConnectionCapabilities);
    return;
  }
  const launchCommand = parseBrowserConnectionLaunchCommand(value);
  if (path === startPath || launchCommand?.action === 'cancel-launch') {
    const request = path === startPath ? parseStart(value) : null;
    const reply = request
      ? openProvider(request, reviewTabId)
      : launchCommand && launchStatus(launchCommand, reviewTabId);
    if (!reply) return;
    void reply.then(respond, () => {
      respond({ ok: false, reason: 'interrupted' });
    });
    return true;
  }
  const provider = providersByReviewPath.get(path);
  if (!provider) return;
  const request = parseBrowserConnectionReviewCommand(value);
  if (!request) return;
  void handle({ ...request, provider }, reviewTabId).then(respond, () => {
    respond({ ok: false, reason: 'interrupted' });
  });
  return true;
});
