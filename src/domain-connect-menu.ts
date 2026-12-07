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
  if (!key || !parseDomainConnectLink(link)) {
    await chrome.tabs.update(tabId, { url: `${page}#domain-connect` });
    return;
  }
  await chrome.storage.session.set({
    [key]: { link, expiresAt: Date.now() + domainConnectReviewLifetimeMs },
  });
  try {
    // Keep the initiating tab so services can read their tab-scoped callback state.
    await chrome.tabs.update(tabId, { url: `${page}#${id}` });
  } catch (error) {
    await chrome.storage.session.remove(key);
    throw error;
  }
}
