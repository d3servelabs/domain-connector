import { cp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  browserConnectionProviders,
  browserConnectionProvidersList,
} from './src/bridge/browser-connection-providers';
import {
  browserConnectionPreviewExtension,
  browserConnectionStoreLanes,
} from './src/bridge/browser-extension-bridge';
import { version as packageVersion } from './package.json';

const channel = process.env.NAMEFI_EXTENSION_CHANNEL;
if (channel !== undefined && channel !== 'dev' && channel !== 'prod') {
  throw new Error('NAMEFI_EXTENSION_CHANNEL must be dev or prod.');
}
const { origin: releaseOrigin } =
  browserConnectionStoreLanes[channel ?? 'prod'];
const namefi = new URL(process.env.NAMEFI_EXTENSION_ORIGIN ?? releaseOrigin);
if (channel && namefi.origin !== releaseOrigin) {
  throw new Error(`The ${channel} release must target ${releaseOrigin}.`);
}
const isDev = namefi.origin === browserConnectionStoreLanes.dev.origin;
const version = process.env.NAMEFI_EXTENSION_VERSION || packageVersion;
const versionParts = version.split('.');
if (
  versionParts.length > 4 ||
  versionParts.every((part) => part === '0') ||
  versionParts.some((part) => {
    const value = Number(part);
    return (
      !Number.isInteger(value) ||
      value < 0 ||
      value > 65535 ||
      String(value) !== part
    );
  })
) {
  throw new Error(
    'Use a Chrome version with one to four integers from 0 to 65535, without leading zeros.',
  );
}
const providers = browserConnectionProvidersList.map((id) => {
  const { origin } = browserConnectionProviders[id];
  const url = new URL(
    process.env[`NAMEFI_EXTENSION_TEST_${id.toUpperCase()}_ORIGIN`] ?? origin,
  );
  return { id, origin, url };
});
const isLoopback = (url: URL) =>
  url.hostname === 'localhost' || url.hostname.endsWith('.localhost');
const usesQaIdentity =
  namefi.origin === 'https://namefi.run' ||
  (namefi.protocol === 'https:' &&
    /^frontend-pr-\d+\.preview\.namefi\.dev$/.test(namefi.host));
const validProvider = (url: URL, origin: string) =>
  url.href === `${url.origin}/` &&
  (url.origin === origin ||
    (url.protocol === 'http:' && isLoopback(url) && isLoopback(namefi)));

if (
  namefi.href !== `${namefi.origin}/` ||
  (namefi.protocol !== 'https:' &&
    (namefi.protocol !== 'http:' || !isLoopback(namefi))) ||
  providers.some(({ url, origin }) => !validProvider(url, origin)) ||
  new Set(providers.map(({ url }) => url.origin)).size !== providers.length
) {
  throw new Error(
    'Use the supported provider origins or distinct local fixture origins.',
  );
}

const extensionProject = import.meta.dir;
const outdir = resolve(process.argv[2] ?? resolve(extensionProject, 'dist'));
await mkdir(outdir, { recursive: true });
const result = await Bun.build({
  entrypoints: [
    resolve(extensionProject, 'src/worker.ts'),
    resolve(extensionProject, 'src/connect.ts'),
  ],
  outdir,
  target: 'browser',
  format: 'esm',
  define: {
    NAMEFI_ORIGIN: JSON.stringify(namefi.origin),
    PROVIDER_ORIGINS: JSON.stringify(
      Object.fromEntries(providers.map(({ id, url }) => [id, url.origin])),
    ),
  },
});
if (!result.success) throw new AggregateError(result.logs, 'Build failed.');

const icons = {
  16: 'icons/namefi-16.png',
  32: 'icons/namefi-32.png',
  48: 'icons/namefi-48.png',
  128: 'icons/namefi-128.png',
};
await Promise.all([
  cp(
    resolve(extensionProject, 'src/connect.html'),
    resolve(outdir, 'connect.html'),
  ),
  cp(resolve(extensionProject, 'icons'), resolve(outdir, 'icons'), {
    recursive: true,
  }),
]);

// Manifest match patterns omit ports. The worker checks the exact origin.
const manifest = {
  manifest_version: 3,
  name: isDev
    ? 'Connect domains with Namefi - BETA'
    : 'Connect domains with Namefi',
  short_name: isDev ? 'Namefi Dev' : 'Namefi',
  version,
  minimum_chrome_version: '120',
  ...(usesQaIdentity && { key: browserConnectionPreviewExtension.publicKey }),
  description: isDev
    ? 'For testing domain connections on Namefi Dev.'
    : 'Connect Namefi domains to apps or review Domain Connect links before opening your DNS provider.',
  homepage_url: namefi.origin,
  permissions: ['activeTab', 'scripting', 'storage', 'contextMenus'],
  optional_host_permissions: providers.map(
    ({ url }) => `${url.protocol}//${url.hostname}/*`,
  ),
  background: { service_worker: 'worker.js', type: 'module' },
  icons,
  action: {
    default_title: isDev
      ? 'Connect a domain with Namefi Dev'
      : 'Connect a domain with Namefi',
    default_icon: { 16: icons[16], 32: icons[32] },
  },
  ...(providers.some(({ url }) => isLoopback(url)) && {
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+Y' },
      },
    },
  }),
  externally_connectable: {
    matches: [`${namefi.protocol}//${namefi.hostname}/*`],
  },
};
await writeFile(
  resolve(outdir, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
console.log(outdir);
