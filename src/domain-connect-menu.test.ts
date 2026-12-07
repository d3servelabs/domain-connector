import { beforeEach, expect, it, vi } from 'vitest';
import type { chrome } from './browser';
import './domain-connect-menu';

const mock = vi.hoisted(() => ({
  install: vi.fn<typeof chrome.runtime.onInstalled.addListener>(),
  click: vi.fn<typeof chrome.contextMenus.onClicked.addListener>(),
  create: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
}));

vi.mock('./browser', () => ({
  chrome: {
    contextMenus: {
      create: mock.create,
      onClicked: { addListener: mock.click },
    },
    runtime: {
      getURL: (path: string) => `chrome-extension://fixture/${path}`,
      onInstalled: { addListener: mock.install },
    },
    tabs: { update: mock.update },
    storage: { session: { set: mock.set } },
  },
}));

const id = 'review-domain-connect-link';
const link =
  'https://dns-provider.example/v2/domainTemplates/providers/site.example/services/web/apply?domain=example.com';

beforeEach(() => {
  mock.update.mockClear();
  mock.set.mockClear();
});

it('registers the menu for HTTPS apply links', () => {
  mock.install.mock.calls[0]?.[0]({ reason: 'install' });
  expect(mock.create).toHaveBeenCalledWith({
    id,
    title: 'Review Domain Connect link',
    contexts: ['link'],
    targetUrlPatterns: [
      'https://*/*v2/domainTemplates/providers/*/services/*/apply*',
    ],
  });
});

it('opens a review in the initiating tab with the link kept in session storage', async () => {
  mock.click.mock.calls[0]?.[0]({ menuItemId: id, linkUrl: link }, { id: 8 });
  await vi.waitFor(() => expect(mock.update).toHaveBeenCalledOnce());
  const [tabId, { url }] = mock.update.mock.calls[0] ?? [];
  expect(tabId).toBe(8);
  const review = new URL(url);
  expect(review.pathname).toBe('/connect.html');
  expect(review.search).toBe('');
  expect(mock.set).toHaveBeenCalledWith({
    [`domain-connect-review:${review.hash.slice(1)}`]: {
      link,
      expiresAt: expect.any(Number),
    },
  });
});

it('discards malformed links before navigating to the review page', () => {
  mock.click.mock.calls[0]?.[0](
    { menuItemId: id, linkUrl: 'https://dns-provider.example/' },
    { id: 8 },
  );
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).toHaveBeenCalledWith(8, {
    url: 'chrome-extension://fixture/connect.html#domain-connect',
  });
});
