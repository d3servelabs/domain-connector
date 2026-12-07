import type {
  VercelBridgeCommand,
  VercelBridgeReply,
  VercelDashboardState,
  VercelHostname,
  VercelProject,
  VercelRecord,
} from '../../bridge/browser-extension-bridge';
import { chrome, runDashboardScript } from '../../browser';
import {
  isHostname,
  type ProviderAdapter,
  type ProviderAttempt,
  type ReviewAttempt,
  type ReviewContext,
} from '../adapter';
import { runVercelDashboard } from './dashboard';

const slug = /^[a-z0-9][a-z0-9._-]{0,99}$/;

type VercelAttempt = ReviewAttempt & {
  provider: 'vercel';
  project: VercelProject;
  website?: VercelHostname;
  selection: VercelHostname | null;
  records?: VercelRecord[];
  submissionPending: boolean;
  submissionStartedAt?: number;
  completed?: true;
};

function getProject(url: URL): VercelProject | null {
  const [team, project, settings, domains, extra] = url.pathname
    .slice(1)
    .split('/');
  return !url.search &&
    !url.hash &&
    team &&
    project &&
    slug.test(team) &&
    slug.test(project) &&
    settings === 'settings' &&
    domains === 'domains' &&
    extra === undefined
    ? { team, project }
    : null;
}

function parseWebsite(value: unknown): VercelHostname | null {
  if (typeof value !== 'object' || value === null) return null;
  const { hostname, zoneName, redirectFrom } = value as Record<string, unknown>;
  if (!isHostname(hostname) || !isHostname(zoneName)) return null;
  if (
    hostname !== zoneName &&
    hostname.slice(hostname.indexOf('.') + 1) !== zoneName
  )
    return null;
  if (
    redirectFrom !== undefined &&
    (!isHostname(redirectFrom) ||
      (hostname === zoneName
        ? redirectFrom !== `www.${zoneName}`
        : hostname !== `www.${zoneName}` || redirectFrom !== zoneName))
  )
    return null;
  return {
    hostname,
    zoneName,
    ...(typeof redirectFrom === 'string' && { redirectFrom }),
  };
}

function getVercelOverview(url: URL): VercelProject | undefined {
  const [team, project, section, extra] = url.pathname.slice(1).split('/');
  if (
    team &&
    project &&
    slug.test(team) &&
    slug.test(project) &&
    (section === undefined || section === 'deployments') &&
    extra === undefined
  )
    return { team, project };
}

// Only a selected project has settings navigation for its exact team and slug.
// The function is serialized into the provider tab and has no runtime imports.
async function isVercelOverview(
  origin: string,
  pathname: string,
  settings: string,
) {
  if (location.origin !== origin || location.pathname !== pathname)
    return false;
  return Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[href]'),
  ).some(
    (link) =>
      link.origin === origin &&
      [settings, `${settings}/general`, `${settings}/domains`].includes(
        link.pathname,
      ),
  );
}

function withObservedRecords(
  observed: VercelDashboardState,
  attempt: VercelAttempt,
  selection: VercelHostname,
): VercelDashboardState {
  if (observed.kind !== 'attached' && observed.kind !== 'valid')
    return observed;
  const configured = observed.configuredHosts ?? [];
  const current = observed.records ?? [];
  const recordHostname = (record: VercelRecord) => {
    if (record.type === 'TXT') {
      return record.value.slice('vc-domain-verify='.length).split(',')[0];
    }
    if (record.type === 'A') return selection.zoneName;
    return record.name.includes('.')
      ? record.name
      : `${record.name}.${selection.zoneName}`;
  };
  const displayed = new Set(
    current.filter((record) => record.type !== 'TXT').map(recordHostname),
  );
  const cached = (attempt.records ?? []).filter((record) => {
    const host = recordHostname(record);
    return host && configured.includes(host) && !displayed.has(host);
  });
  const records = [...current, ...cached];
  return records.length > 0 ? { ...observed, records } : observed;
}

function readAttempt(
  attempt: ProviderAttempt | undefined,
): VercelAttempt | undefined {
  if (attempt?.provider === 'vercel' && 'project' in attempt)
    return attempt as VercelAttempt;
}

function readCommand(
  value: Record<string, unknown>,
): VercelBridgeCommand | null {
  const { action } = value;
  switch (action) {
    case 'context':
    case 'focus':
    case 'inspect':
    case 'refresh':
    case 'reset':
    case 'finish':
      return { action };
    case 'attach':
    case 'recover':
    case 'resume': {
      const website = parseWebsite(value);
      return website && { action, ...website };
    }
    default:
      return null;
  }
}

async function review(
  { tabId: providerTabId, save, isCurrent }: ReviewContext,
  attempt: VercelAttempt,
  request: VercelBridgeCommand,
  origin: string,
): Promise<VercelBridgeReply> {
  const reply = () => ({
    ok: true as const,
    project: attempt.project,
    selection: attempt.selection,
    zoneName: attempt.zoneName,
    websiteAddresses: true as const,
    ...(attempt.website && { website: attempt.website }),
  });
  if (request.action === 'context') return reply();
  if (request.action === 'focus') {
    await chrome.tabs.update(providerTabId, { active: true });
    return reply();
  }
  if (request.action === 'reset') {
    attempt.website = undefined;
    attempt.selection = null;
    attempt.records = undefined;
    attempt.submissionPending = false;
    attempt.submissionStartedAt = undefined;
    await save(attempt);
    return reply();
  }
  if (request.action === 'finish') {
    // The review tab can reload until expiry. The toolbar starts a new connection.
    attempt.completed = true;
    await save(attempt);
    return reply();
  }
  const attaching = request.action === 'attach' || request.action === 'resume';
  let selection = attempt.selection;
  if (attaching || request.action === 'recover') {
    const { hostname, zoneName, redirectFrom } = request;
    const approved = attempt.selection ?? attempt.website;
    if (
      (attempt.zoneName && attempt.zoneName !== zoneName) ||
      (approved &&
        (approved.hostname !== hostname ||
          approved.zoneName !== zoneName ||
          approved.redirectFrom !== redirectFrom))
    )
      return { ok: false, reason: 'wrong-tab' };
    selection = { hostname, zoneName, ...(redirectFrom && { redirectFrom }) };
    if (attaching) {
      attempt.selection = selection;
      await save(attempt);
    }
  }
  if (!selection) return reply();
  const run = async (operation: 'inspect' | 'attach' | 'refresh') => {
    return runDashboardScript(
      providerTabId,
      origin,
      runVercelDashboard,
      operation,
      {
        ...attempt.project,
        ...selection,
        origin,
        waitingForAttachment:
          attempt.submissionStartedAt !== undefined &&
          Date.now() - attempt.submissionStartedAt < 20_000,
      },
    );
  };
  let observed = await run('inspect');
  // The first inspection can expand the matching card before records render.
  for (
    let readAttempt = 0;
    request.action === 'recover' &&
    observed?.kind === 'working' &&
    readAttempt < 4;
    readAttempt++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    observed = await run('inspect');
  }
  if (!observed) return { ok: false, reason: 'interrupted' };
  observed = withObservedRecords(observed, attempt, selection);
  if (request.action === 'recover') {
    if (observed.kind !== 'attached' && observed.kind !== 'valid')
      return { ...reply(), dashboard: observed };
    attempt.selection = selection;
    attempt.records = observed.records;
    await save(attempt);
    return { ...reply(), dashboard: observed };
  }
  if ('records' in observed && observed.records?.length) {
    attempt.records = observed.records;
    await save(attempt);
  }
  if (attaching && observed.kind === 'detached') {
    if (attempt.submissionPending && request.action !== 'resume') {
      return { ...reply(), dashboard: observed };
    }
    if (!(await isCurrent())) return { ok: false, reason: 'expired' };
    const wasPending = attempt.submissionPending;
    attempt.submissionPending = true;
    attempt.submissionStartedAt = Date.now();
    await save(attempt);
    const dashboard = await run('attach');
    if (!wasPending && dashboard?.kind === 'working') {
      // The dashboard runner only reports working before it submits the form.
      attempt.submissionPending = false;
      attempt.submissionStartedAt = undefined;
      await save(attempt);
    } else if (
      dashboard &&
      'records' in dashboard &&
      dashboard.records?.length
    ) {
      attempt.records = dashboard.records;
      await save(attempt);
    }
    return { ...reply(), dashboard };
  }
  if (request.action === 'refresh' && observed.kind === 'attached') {
    return { ...reply(), dashboard: await run('refresh') };
  }
  return { ...reply(), dashboard: observed };
}

export function vercelAdapter(origin: string): ProviderAdapter {
  return {
    parseStart(value, zoneName) {
      const { website } = value;
      if (
        typeof website !== 'object' ||
        website === null ||
        ('zoneName' in website && website.zoneName !== zoneName)
      )
        return null;
      const selection = parseWebsite({ ...website, zoneName });
      return selection ? { website: selection } : null;
    },
    bind(url, common, options, previous): VercelAttempt | undefined {
      const project = getProject(url);
      if (!project) return;
      const prior = readAttempt(previous);
      const resume =
        prior &&
        !prior.completed &&
        prior.expiresAt > Date.now() &&
        prior.zoneName === undefined &&
        prior.project.team === project.team &&
        prior.project.project === project.project;
      const website =
        options && 'website' in options ? parseWebsite(options.website) : null;
      return {
        ...common,
        provider: 'vercel',
        project,
        ...(website && { website }),
        selection: resume ? prior.selection : null,
        records: resume ? prior.records : undefined,
        submissionPending: resume ? prior.submissionPending : false,
        submissionStartedAt: resume ? prior.submissionStartedAt : undefined,
      };
    },
    async targetUrl(url, tabId) {
      const project = getVercelOverview(url);
      if (!project) return;
      const settings = `/${project.team}/${project.project}/settings`;
      if (
        await runDashboardScript(
          tabId,
          origin,
          isVercelOverview,
          origin,
          url.pathname,
          settings,
        )
      )
        return new URL(`${settings}/domains`, origin);
    },
    matches(url, candidate) {
      const attempt = readAttempt(candidate);
      const project = getProject(url);
      return Boolean(
        project &&
          attempt &&
          project.team === attempt.project.team &&
          project.project === attempt.project.project,
      );
    },
    async review(context, candidate, value) {
      const attempt = readAttempt(candidate);
      const command = readCommand(value);
      if (!attempt || !command) return { ok: false, reason: 'wrong-tab' };
      return review(context, attempt, command, origin);
    },
  };
}
