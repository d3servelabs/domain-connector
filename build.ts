import { createPublicKey } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  browserConnectionProviders,
  browserConnectionProvidersList,
} from './src/bridge/browser-connection-providers';
import { version as packageVersion } from './package.json';

const isLoopback = (url: URL) =>
  url.hostname === 'localhost' || url.hostname.endsWith('.localhost');

async function loadProfile(path: string | undefined) {
  if (path === undefined) return;
  const raw: unknown = await readFile(path, 'utf8')
    .then((contents) => JSON.parse(contents))
    .catch(() => {
      throw new Error(
        'DOMAIN_CONNECTOR_PROFILE must point to a readable JSON file.',
      );
    });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The build profile must be a JSON object.');
  }
  const fields = raw as Record<string, unknown>;
  const required = [
    'origin',
    'name',
    'shortName',
    'description',
    'actionTitle',
  ];
  if (
    Object.keys(fields).some(
      (field) => !required.includes(field) && field !== 'publicKey',
    )
  ) {
    throw new Error('The build profile contains an unsupported field.');
  }
  function readString(field: string) {
    const value = fields[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(
        `The build profile field "${field}" must be a nonempty string.`,
      );
    }
    return value;
  }

  const originValue = readString('origin');
  const origin = URL.canParse(originValue) ? new URL(originValue) : undefined;
  if (
    !origin ||
    origin.href !== `${origin.origin}/` ||
    (origin.protocol !== 'https:' &&
      (origin.protocol !== 'http:' || !isLoopback(origin)))
  ) {
    throw new Error(
      'The build profile origin must be an HTTPS or localhost HTTP origin.',
    );
  }

  const publicKey = 'publicKey' in fields ? readString('publicKey') : undefined;
  if (publicKey) {
    try {
      const key = Buffer.from(publicKey, 'base64');
      if (key.toString('base64') !== publicKey)
        throw new Error('Invalid base64.');
      createPublicKey({ key, format: 'der', type: 'spki' });
    } catch {
      throw new Error(
        'The build profile publicKey must be a Base64-encoded DER public key.',
      );
    }
  }
  return {
    origin,
    name: readString('name'),
    shortName: readString('shortName'),
    description: readString('description'),
    actionTitle: readString('actionTitle'),
    publicKey,
  };
}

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
      const fixture = isLoopback(profile.origin)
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
if (
  [
    projectPath,
    resolve(projectPath, 'src'),
    resolve(projectPath, 'icons'),
  ].includes(outputPath)
) {
  throw new Error(
    'Use a build output directory separate from the extension source.',
  );
}
const iconOutput = resolve(outputPath, 'icons');
const iconDirectory = await lstat(iconOutput).catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  },
);
if (iconDirectory?.isSymbolicLink()) {
  throw new Error(
    'The build output icons directory must be a regular directory.',
  );
}
const result = await Bun.build({
  entrypoints: [
    resolve(extensionProject, `src/${worker}.ts`),
    resolve(extensionProject, 'src/connect.ts'),
  ],
  outdir,
  target: 'browser',
  format: 'esm',
  env: 'disable',
  minify: profile ? false : { syntax: true },
  define: {
    GUIDED_SETUP: String(Boolean(profile)),
    ...(profile && {
      NAMEFI_ORIGIN: JSON.stringify(profile.origin.origin),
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
  rm(resolve(outdir, profile ? 'domain-connect-menu.js' : 'worker.js'), {
    force: true,
  }),
  ...(profile
    ? [
        cp(resolve(extensionProject, 'icons'), resolve(outdir, 'icons'), {
          recursive: true,
        }),
      ]
    : Object.values(icons).map((icon) =>
        rm(resolve(outdir, icon), { force: true }),
      )),
]);

// Manifest match patterns omit ports. The worker checks the exact origin.
const manifest = {
  manifest_version: 3,
  name: profile?.name ?? 'Domain Connector',
  short_name: profile?.shortName ?? 'Domain Link',
  version,
  minimum_chrome_version: '120',
  description:
    profile?.description ??
    'Review Domain Connect links before opening your DNS provider.',
  permissions: profile
    ? ['activeTab', 'scripting', 'storage', 'contextMenus']
    : ['storage', 'contextMenus'],
  background: { service_worker: `${worker}.js`, type: 'module' },
  ...(profile && {
    ...(profile.publicKey && { key: profile.publicKey }),
    homepage_url: profile.origin.origin,
    optional_host_permissions: providers.map(
      ({ url }) => `${url.protocol}//${url.hostname}/*`,
    ),
    icons,
    action: {
      default_title: profile.actionTitle,
      default_icon: { 16: icons[16], 32: icons[32] },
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
  resolve(outdir, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
console.log(outdir);
