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
} from './bridge/browser-extension-bridge';
import {
  browserConnectionProviders,
  type BrowserConnectionProvider,
  isBrowserConnectionProvider,
} from './bridge/browser-connection-providers';
import {
  type AccessAction,
  type AccessReply,
  chrome,
  runDashboardScript,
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
import { shortIo } from './providers/short-io/dashboard';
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
const nativeProvidersByOrigin = new Map([[shortIo.origin, shortIo]]);
const providersByReviewPath = new Map<string, BrowserConnectionProvider>(
  GUIDED_APPS.map((id) => [reviewPathFor(id), id]),
);

type StartRequest = {
  provider: BrowserConnectionProvider;
  zoneName: string;
  options: object;
};

type LaunchRef = { id: string; providerTabId: number };

type StartIntent = StartRequest &
  LaunchRef & {
    openerTabId: number;
    expiresAt: number;
    needsAccess: boolean;
    reviewPath?: string;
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
  return options ? { provider, zoneName, options } : null;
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
    launch.reviewPath ||
    !(await hasDashboardConsent())
  )
    return;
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
}

async function focusReviewFromProvider(
  launch: StartIntent,
  providerUrl: string,
) {
  const { openerTabId, providerTabId } = launch;
  const { windowId } = await chrome.tabs.get(openerTabId);
  if (windowId === undefined || !(await chrome.windows.get(windowId)).focused)
    return;
  const provider = await chrome.tabs.get(providerTabId);
  if (
    provider.active &&
    provider.windowId === windowId &&
    committedTabUrl(provider) === providerUrl
  )
    await chrome.tabs.update(openerTabId, { active: true });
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
    if (tab.active)
      await focusReviewFromProvider(launch, current.href).catch(() => {});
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

async function openNativeSetup(tab: Tab) {
  const activeUrl = committedTabUrl(tab);
  if (!activeUrl || tab.id === undefined) return false;
  const url = new URL(activeUrl);
  const provider = nativeProvidersByOrigin.get(url.origin);
  if (!provider) return false;
  if (busy.has(tab.id)) return true;
  busy.add(tab.id);
  try {
    if (
      provider.dashboardRoute.test(url.pathname) &&
      (await runDashboardScript(
        tab.id,
        url.origin,
        provider.openConfiguration,
        activeUrl,
      ).catch(() => false))
    )
      return true;

    const path = provider.setupPath(url.pathname);
    if (path && committedTabUrl(await chrome.tabs.get(tab.id)) === activeUrl)
      await chrome.tabs.update(tab.id, { url: new URL(path, url).href });
    return true;
  } finally {
    busy.delete(tab.id);
  }
}

async function handle(
  request: BrowserRequest,
  reviewTabId: number,
): Promise<{ ok: boolean; reason?: string }> {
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
    if (attempt.guided && (await getLaunch(providerTabId))?.id !== attempt.id)
      return { ok: false, reason: 'expired' };

    if (attempt.provider !== request.provider)
      return { ok: false, reason: 'wrong-tab' };
    if (!(await hasDashboardConsent()))
      return { ok: false, reason: 'interrupted' };
    return await adapters[request.provider].review(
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
  void openNativeSetup(tab)
    .then((handled) => handled || start(tab))
    .catch((error: unknown) => {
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

chrome.runtime.onMessage.addListener((message, sender, respond) => {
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
