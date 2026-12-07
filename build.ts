import { cp, lstat, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  browserConnectionProviders,
  browserConnectionProvidersList,
} from './src/bridge/browser-connection-providers';
import { iconPaths, isLoopback, loadProfile } from './scripts/build-profile';
import { version as packageVersion } from './package.json';
import manifestDefaults from './manifest.defaults.json';

const profile = await loadProfile(process.env.DOMAIN_CONNECTOR_PROFILE);
const version = process.env.DOMAIN_CONNECTOR_VERSION || packageVersion;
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

const providers = profile
  ? browserConnectionProvidersList.map((id) => {
      const { origin } = browserConnectionProviders[id];
      const fixture =
        isLoopback(profile.origin) && profile.apps.includes(id)
          ? process.env[`DOMAIN_CONNECTOR_TEST_${id.toUpperCase()}_ORIGIN`]
          : undefined;
      const url = new URL(fixture ?? origin);
      if (
        url.href !== `${url.origin}/` ||
        (url.origin !== origin &&
          (url.protocol !== 'http:' || !isLoopback(url)))
      ) {
        throw new Error(
          'Use the supported provider origins or local fixture origins.',
        );
      }
      return { id, url };
    })
  : [];
if (new Set(providers.map(({ url }) => url.origin)).size !== providers.length) {
  throw new Error('Use distinct local fixture origins.');
}

const extensionProject = import.meta.dir;
const outdir = resolve(process.argv[2] ?? resolve(extensionProject, 'dist'));
const worker = profile ? 'worker' : 'domain-connect-menu';
await mkdir(outdir, { recursive: true });
const [projectPath, outputPath] = await Promise.all([
  realpath(extensionProject),
  realpath(outdir),
]);
const projectRelativeOutput = relative(projectPath, outputPath);
const outputOutsideProject =
  projectRelativeOutput === '..' ||
  projectRelativeOutput.startsWith(`..${sep}`) ||
  isAbsolute(projectRelativeOutput);
const [outputDirectory] = projectRelativeOutput.split(sep);
if (
  !outputOutsideProject &&
  [
    '',
    '.git',
    '.github',
    'docs',
    'icons',
    'node_modules',
    'scripts',
    'src',
  ].includes(outputDirectory)
) {
  throw new Error(
    'Use a build output directory separate from the extension source.',
  );
}
const iconOutput = resolve(outputPath, 'icons');
for (const path of [
  'connect.html',
  'connect.js',
  'manifest.json',
  'worker.js',
  'domain-connect-menu.js',
  'icons',
  ...Object.values(iconPaths),
]) {
  const entry = await lstat(resolve(outputPath, path)).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    },
  );
  if (entry && !(path === 'icons' ? entry.isDirectory() : entry.isFile()))
    throw new Error(`The build output has an unexpected entry at "${path}".`);
}
const result = await Bun.build({
  entrypoints: [
    resolve(extensionProject, `src/${worker}.ts`),
    resolve(extensionProject, 'src/connect.ts'),
  ],
  outdir: outputPath,
  target: 'browser',
  format: 'esm',
  env: 'disable',
  minify: profile ? false : { syntax: true },
  define: {
    GUIDED_SETUP: String(Boolean(profile)),
    GUIDED_SETUP_ICONS: String(Boolean(profile?.icons)),
    ...(profile && {
      DNS_PROVIDER_ORIGIN: JSON.stringify(profile.origin.origin),
      GUIDED_REVIEW_BASE_PATH: JSON.stringify(profile.reviewBasePath),
      GUIDED_HOME_PATH: JSON.stringify(profile.homePath),
      GUIDED_EXTENSION_NAME: JSON.stringify(profile.shortName),
      GUIDED_APPS: JSON.stringify(profile.apps),
      PROVIDER_ORIGINS: JSON.stringify(
        Object.fromEntries(providers.map(({ id, url }) => [id, url.origin])),
      ),
      PROVIDER_NAMES: JSON.stringify(
        Object.fromEntries(
          providers.map(({ id }) => [id, browserConnectionProviders[id].name]),
        ),
      ),
    }),
  },
});
if (!result.success) throw new AggregateError(result.logs, 'Build failed.');

if (profile?.icons) await mkdir(iconOutput, { recursive: true });
await Promise.all([
  cp(
    resolve(extensionProject, 'src/connect.html'),
    resolve(outputPath, 'connect.html'),
  ),
  rm(resolve(outputPath, profile ? 'domain-connect-menu.js' : 'worker.js'), {
    force: true,
  }),
  ...(profile?.icons
    ? [...profile.icons].map(([path, bytes]) =>
        writeFile(resolve(outputPath, path), bytes),
      )
    : Object.values(iconPaths).map((path) =>
        rm(resolve(outputPath, path), { force: true }),
      )),
]);

// Manifest match patterns omit ports. The worker checks the exact origin.
const manifest = {
  ...manifestDefaults,
  version,
  permissions: profile
    ? ['activeTab', 'scripting', 'storage', 'contextMenus']
    : ['storage', 'contextMenus'],
  background: { service_worker: `${worker}.js`, type: 'module' },
  ...(profile && {
    name: profile.name,
    short_name: profile.shortName,
    description: profile.description,
    ...(profile.publicKey && { key: profile.publicKey }),
    homepage_url: profile.origin.origin,
    optional_host_permissions: providers
      .filter(({ id }) => profile.apps.includes(id))
      .map(({ url }) => `${url.protocol}//${url.hostname}/*`),
    ...(profile.icons && { icons: iconPaths }),
    action: {
      default_title: profile.actionTitle,
      ...(profile.icons && {
        default_icon: { 16: iconPaths[16], 32: iconPaths[32] },
      }),
    },
    externally_connectable: {
      matches: [`${profile.origin.protocol}//${profile.origin.hostname}/*`],
    },
  }),
  ...(providers.some(({ url }) => isLoopback(url)) && {
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+Y' },
      },
    },
  }),
};
await writeFile(
  resolve(outputPath, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
console.log(outdir);
