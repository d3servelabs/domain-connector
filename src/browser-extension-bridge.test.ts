import { describe, expect, test } from 'vitest';
import {
  browserConnectionLauncherPath,
  browserConnectionReviewPath,
  browserConnectionStartPath,
  isBrowserConnectionPath,
  formatBrowserConnectionReviewFragment,
  parseBrowserConnectionCapabilities,
  parseBrowserConnectionLaunchCommand,
  parseBrowserConnectionLaunchReply,
  parseBrowserConnectionReviewCommand,
  parseBrowserConnectionReviewFragment,
  parseBrowserConnectionReviewPath,
  parseBrowserConnectionStartReply,
} from './bridge/browser-extension-bridge';

const launch = {
  extension: 'abcdefghijklmnopabcdefghijklmnop',
  attemptId: '9beccaa1-fe9c-4211-9c93-ad7b66a55b77',
  providerTabId: 1,
};
const reviewPath = browserConnectionReviewPath('resend');
const fragment = formatBrowserConnectionReviewFragment(launch);

describe('guided bridge v1', () => {
  test('derives the launcher and review paths from the configured base', () => {
    expect(browserConnectionStartPath).toBe('/domains/connect/start');
    expect(reviewPath).toBe('/domains/connect/resend');
    expect(browserConnectionLauncherPath('/settings/setup')).toBe(
      '/settings/setup/start',
    );
    expect(browserConnectionReviewPath('resend', '/settings/setup')).toBe(
      '/settings/setup/resend',
    );
  });

  test.each([
    '//provider.example',
    '/setup/',
    '/setup/../domains',
    '/setup?tab=dns',
    '/setup#dns',
    '/setup%2Fstart',
    '/setup\\start',
    '/setup\n',
  ])('rejects ambiguous build profile path %j', (path) => {
    expect(isBrowserConnectionPath(path)).toBe(false);
  });

  test('accepts old capabilities replies and ignores newer app IDs', () => {
    expect(
      parseBrowserConnectionCapabilities({
        ok: true,
        providers: ['vercel', 'next-app'],
      }),
    ).toEqual({ ok: true, providers: ['vercel'] });
    expect(
      parseBrowserConnectionCapabilities({
        ok: true,
        providers: ['vercel', 'resend'],
        hostnameProviders: ['resend', 'netlify'],
        apexProviders: ['vercel', 'netlify'],
      }),
    ).toEqual({
      ok: true,
      providers: ['vercel', 'resend'],
      hostnameProviders: ['resend'],
      apexProviders: [],
    });
  });

  test('keeps waiting, provider input, and review replies distinct', () => {
    expect(parseBrowserConnectionLaunchReply({ ok: true })).toEqual({
      ok: true,
    });
    expect(
      parseBrowserConnectionLaunchReply({ ok: true, needsProviderInput: true }),
    ).toEqual({ ok: true, needsProviderInput: true });
    expect(
      parseBrowserConnectionLaunchReply({
        ok: true,
        reviewPath,
        needsProviderInput: true,
      }),
    ).toBeNull();
    expect(
      parseBrowserConnectionStartReply({ ok: true, launchId: '-'.repeat(36) }),
    ).toBeNull();
    const presenceProbe = {
      action: 'launch-status',
      version: 1,
      launchId: '00000000-0000-0000-0000-000000000000',
    };
    expect(parseBrowserConnectionLaunchCommand(presenceProbe)).toEqual(
      presenceProbe,
    );
  });

  test('round trips a browser fragment and drops the former zone hint', () => {
    expect(parseBrowserConnectionReviewFragment(`#${fragment}`)).toEqual(
      launch,
    );
    expect(
      parseBrowserConnectionReviewPath(
        `${reviewPath}#${fragment}&zone=example.test`,
        reviewPath,
        launch,
      ),
    ).toBe(`${reviewPath}#${fragment}`);
    expect(
      parseBrowserConnectionReviewFragment(`#${fragment}&providerTab=2`),
    ).toBeNull();
    expect(parseBrowserConnectionReviewFragment(`#${fragment}e0`)).toBeNull();
  });

  test('requires the relative route, extension ID, and attempt ID to match', () => {
    const value = `${reviewPath}#${fragment}`;
    expect(
      parseBrowserConnectionReviewPath(
        `https://dns.example${value}`,
        reviewPath,
        launch,
      ),
    ).toBeNull();
    expect(
      parseBrowserConnectionReviewPath(
        value,
        browserConnectionReviewPath('netlify'),
        launch,
      ),
    ).toBeNull();
    expect(
      parseBrowserConnectionReviewPath(value, reviewPath, {
        ...launch,
        attemptId: '00000000-0000-0000-0000-000000000000',
      }),
    ).toBeNull();
  });

  test('checks the review envelope while preserving the adapter payload', () => {
    const value = {
      action: 'refresh',
      version: 1,
      attemptId: launch.attemptId,
      providerTabId: launch.providerTabId,
      expected: { hostname: 'hello.example.test', records: [] },
    };
    expect(parseBrowserConnectionReviewCommand(value)?.value).toBe(value);
    expect(
      parseBrowserConnectionReviewCommand({ ...value, version: 2 }),
    ).toBeNull();
    expect(
      parseBrowserConnectionReviewCommand({ ...value, providerTabId: '1' }),
    ).toBeNull();
  });
});
