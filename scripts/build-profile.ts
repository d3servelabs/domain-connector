import { createPublicKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import defaults from '../build.defaults.json';
import {
  browserConnectionProvidersList,
  isBrowserConnectionProvider,
} from '../src/bridge/browser-connection-providers';
import {
  defaultBrowserConnectionBasePath,
  defaultBrowserConnectionHomePath,
  isBrowserConnectionPath,
} from '../src/bridge/browser-extension-bridge';

export const isLoopback = (url: URL) =>
  url.hostname === 'localhost' || url.hostname.endsWith('.localhost');
export const iconPaths = {
  16: 'icons/16.png',
  32: 'icons/32.png',
  48: 'icons/48.png',
  128: 'icons/128.png',
};
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function decodeBase64(value: string) {
  const buffer = Buffer.from(value, 'base64');
  if (!buffer.length || buffer.toString('base64') !== value)
    throw new Error('Invalid Base64.');
  return buffer;
}

function readIcons(value: unknown): Map<string, Buffer> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== Object.keys(iconPaths).length
  )
    throw new Error('Provide all four icon sizes (16, 32, 48, and 128).');
  const fields = value as Record<string, unknown>;
  const icons = new Map<string, Buffer>();
  for (const [size, path] of Object.entries(iconPaths)) {
    try {
      const encoded = fields[size];
      if (typeof encoded !== 'string') throw new Error('Missing icon.');
      const image = decodeBase64(encoded);
      if (
        image.length < 33 ||
        !image.subarray(0, 8).equals(pngSignature) ||
        image.readUInt32BE(8) !== 13 ||
        image.toString('ascii', 12, 16) !== 'IHDR' ||
        image.readUInt32BE(16) !== Number(size) ||
        image.readUInt32BE(20) !== Number(size)
      )
        throw new Error('Invalid PNG header or dimensions.');
      icons.set(path, image);
    } catch {
      throw new Error(
        `The ${size}px icon must be a Base64-encoded ${size}×${size} PNG.`,
      );
    }
  }
  return icons;
}

export async function loadProfile(path: string | undefined) {
  const raw: unknown =
    path === undefined
      ? {}
      : await readFile(path, 'utf8')
          .then((contents) => JSON.parse(contents))
          .catch(() => {
            throw new Error(
              'DOMAIN_CONNECTOR_PROFILE must point to a readable JSON file.',
            );
          });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The build profile must be a JSON object.');
  }
  const overrides = raw as Record<string, unknown>;
  if (
    Object.keys(overrides).some(
      (field) =>
        !Object.hasOwn(defaults.profile, field) &&
        !['publicKey', 'reviewBasePath', 'homePath', 'apps', 'icons'].includes(
          field,
        ),
    )
  ) {
    throw new Error('The build profile contains an unsupported field.');
  }
  const fields: Record<string, unknown> = { ...defaults.profile, ...overrides };
  function readString(field: string) {
    const value = fields[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(
        `The build profile field "${field}" must be a nonempty string.`,
      );
    }
    return value;
  }

  const originValue = fields.origin === null ? null : readString('origin');
  const origin =
    originValue === null
      ? null
      : URL.canParse(originValue)
        ? new URL(originValue)
        : undefined;
  if (
    origin === undefined ||
    (origin &&
      (origin.href !== `${origin.origin}/` ||
        (origin.protocol !== 'https:' &&
          (origin.protocol !== 'http:' || !isLoopback(origin)))))
  ) {
    throw new Error(
      'Use an HTTPS or localhost HTTP origin, or null for standard Domain Connect only.',
    );
  }
  if (
    origin === null &&
    ['actionTitle', 'apps', 'homePath', 'reviewBasePath'].some((field) =>
      Object.hasOwn(overrides, field),
    )
  )
    throw new Error('Guided setup options require a DNS dashboard origin.');

  const reviewBasePath =
    'reviewBasePath' in fields
      ? fields.reviewBasePath
      : defaultBrowserConnectionBasePath;
  const homePath =
    'homePath' in fields ? fields.homePath : defaultBrowserConnectionHomePath;
  if (!isBrowserConnectionPath(reviewBasePath) || reviewBasePath === '/')
    throw new Error(
      'The reviewBasePath must be a non-root absolute path without a trailing slash.',
    );
  if (!isBrowserConnectionPath(homePath))
    throw new Error(
      'The homePath must be an absolute path without a trailing slash, or "/".',
    );
  const apps = 'apps' in fields ? fields.apps : browserConnectionProvidersList;
  if (
    !Array.isArray(apps) ||
    apps.length === 0 ||
    !apps.every(isBrowserConnectionProvider) ||
    new Set(apps).size !== apps.length
  )
    throw new Error('The apps field must contain unique supported app IDs.');

  const publicKey = 'publicKey' in fields ? readString('publicKey') : undefined;
  if (publicKey) {
    try {
      const key = decodeBase64(publicKey);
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
    reviewBasePath,
    homePath,
    apps,
    icons: 'icons' in fields ? readIcons(fields.icons) : undefined,
  };
}
