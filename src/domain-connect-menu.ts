import { chrome } from './browser';
import {
  domainConnectLinkPatterns,
  domainConnectMenuId,
  domainConnectReviewKey,
  domainConnectReviewLifetimeMs,
  parseDomainConnectLink,
} from './domain-connect';

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== 'install' && reason !== 'update') return;
  chrome.contextMenus.create({
    id: domainConnectMenuId,
    title: 'Review Domain Connect link',
    contexts: ['link'],
    targetUrlPatterns: domainConnectLinkPatterns,
  });
});

chrome.contextMenus.onClicked.addListener(({ menuItemId, linkUrl }, tab) => {
  if (menuItemId !== domainConnectMenuId || !linkUrl || tab?.id === undefined)
    return;
  void openReview(tab.id, linkUrl).catch(() => {
    console.error('Could not open the Domain Connect review page.');
  });
});

async function openReview(tabId: number, link: string) {
  const page = chrome.runtime.getURL('connect.html');
  const id = crypto.randomUUID();
  const key = domainConnectReviewKey(id);
  const request = parseDomainConnectLink(link);
  if (!key || !request) {
    await chrome.tabs.update(tabId, { url: `${page}#domain-connect` });
    return;
  }
  await chrome.storage.session.set({
    [key]: { link, expiresAt: Date.now() + domainConnectReviewLifetimeMs },
  });
  try {
    const url = `${page}#${id}`;
    if (request.hasCallback) {
      // Service callbacks can depend on session storage in the initiating tab.
      await chrome.tabs.update(tabId, { url });
    } else {
      // A provider may finish by closing its tab when there is no callback.
      await chrome.tabs.create({ url, openerTabId: tabId });
    }
  } catch (error) {
    await chrome.storage.session.remove(key);
    throw error;
  }
}
