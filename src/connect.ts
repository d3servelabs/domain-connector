import type { BrowserConnectionProvider } from './bridge/browser-connection-providers';
import { chrome } from './browser';

import {
  domainConnectReviewKey,
  type DomainConnectReview,
  parseDomainConnectLink,
} from './domain-connect';

declare const GUIDED_SETUP: boolean;
declare const GUIDED_SETUP_ICONS: boolean;
declare const GUIDED_EXTENSION_NAME: string;
declare const PROVIDER_NAMES: Record<BrowserConnectionProvider, string>;

const heading = document.getElementById('heading');
const description = document.getElementById('description');
const error = document.getElementById('error');
const allow = document.getElementById('allow');
if (!heading || !description || !error || !(allow instanceof HTMLButtonElement))
  throw new Error('The connection page is missing required controls.');

const controls = { heading, description, error, allow };
const reviewId = location.hash.slice(1);
if (GUIDED_SETUP && !reviewId) {
  if (GUIDED_SETUP_ICONS) {
    const logo = new Image(32, 32);
    logo.src = 'icons/48.png';
    logo.alt = '';
    heading.before(logo);
  }
  document.title = `Connect with ${GUIDED_EXTENSION_NAME}`;
  heading.textContent = document.title;
  await showDashboardConsent(controls);
} else {
  await showDomainConnectReview(controls, reviewId);
}

type Controls = typeof controls;

async function showDomainConnectReview(
  { heading, description, allow }: Controls,
  id: string,
) {
  document.title = 'Review Domain Connect link';
  heading.textContent = document.title;
  description.removeAttribute('data-pending');
  description.textContent =
    'Right-click a current Domain Connect link and choose Review Domain Connect link to start again.';
  const key = domainConnectReviewKey(id);
  if (!key) return;
  const entry = (await chrome.storage.session.get<DomainConnectReview>(key))[
    key
  ];
  await chrome.storage.session.remove(key);
  if (!entry || entry.expiresAt <= Date.now()) return;
  const link = parseDomainConnectLink(entry.link);
  if (!link) return;
  const selection = link.address
    ? `for ${link.address} in ${link.domain}`
    : `in the ${link.domain} zone`;
  description.textContent = `Continue to ${link.origin} to review DNS changes ${selection}.`;
  allow.textContent = 'Continue to DNS provider';
  allow.hidden = false;
  allow.disabled = false;
  allow.addEventListener('click', () => location.replace(link.href), {
    once: true,
  });
}

async function showDashboardConsent({
  heading,
  description,
  error,
  allow,
}: Controls) {
  const reply = await chrome.runtime
    .sendMessage('access-context')
    .catch(() => undefined);
  const context = reply?.ok ? reply.context : undefined;
  description.removeAttribute('data-pending');
  if (!context) {
    description.textContent =
      'Start the connection again from your DNS provider or the app’s domain settings.';
  } else {
    const providerName = PROVIDER_NAMES[context.provider];
    const { needsConsent, originPattern } = context;
    const destination =
      context.source === 'toolbar' ? GUIDED_EXTENSION_NAME : providerName;
    heading.textContent = `Connect to ${providerName}`;
    const notice =
      'The extension uses your signed-in app to add the address you choose and read its DNS settings. Your DNS provider shows the DNS changes for you to approve before publishing.';
    description.textContent =
      [
        needsConsent && notice,
        originPattern && 'Chrome will ask for site access.',
      ]
        .filter(Boolean)
        .join(' ') || `Continue in ${destination}.`;
    const buttonLabel = originPattern
      ? needsConsent
        ? 'Agree and allow access'
        : 'Allow access'
      : needsConsent
        ? 'Agree and continue'
        : `Open ${destination}`;
    allow.textContent = buttonLabel;
    allow.hidden = false;
    allow.disabled = false;
    allow.addEventListener('click', async () => {
      allow.disabled = true;
      const opening = `Opening ${destination}…`;
      allow.textContent = originPattern ? 'Waiting for Chrome…' : opening;
      error.textContent = '';
      try {
        if (
          originPattern &&
          !(await chrome.permissions.request({ origins: [originPattern] }))
        ) {
          error.textContent = 'Allow access in Chrome to continue.';
          allow.textContent = buttonLabel;
          allow.disabled = false;
          allow.focus();
          return;
        }
        allow.textContent = opening;
        const completed = await chrome.runtime.sendMessage('access-granted');
        if (completed?.ok) return;
      } catch {
        // The launcher or provider tab may have closed while Chrome was prompting.
      }
      allow.hidden = true;
      description.textContent =
        context.source === 'toolbar'
          ? `Start again from the app’s domain settings using the ${GUIDED_EXTENSION_NAME} toolbar icon.`
          : 'Start again from your DNS provider.';
    });
  }
}
