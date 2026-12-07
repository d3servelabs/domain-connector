import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';

const profile = {
  origin: 'https://dns.example',
  name: 'Example DNS Connector',
  shortName: 'Example DNS',
  description: 'Guided DNS setup.',
  actionTitle: 'Connect an app',
};
const sizes = [16, 32, 48, 128];
let scratch: string;

function pngChunk(type: string, data: Buffer) {
  const contents = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const header = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(contents));
  return Buffer.concat([header, contents, checksum]);
}

function fixturePng(size: number) {
  const dimensions = Buffer.alloc(13);
  dimensions.writeUInt32BE(size);
  dimensions.writeUInt32BE(size, 4);
  dimensions[8] = 8; // Eight bits per channel.
  dimensions[9] = 2; // RGB.
  const pixels = Buffer.alloc(size * (1 + size * 3), 0);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', dimensions),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function build(settings?: object) {
  const path = join(scratch, 'profile.json');
  if (settings) await writeFile(path, JSON.stringify(settings));
  const env = { ...process.env };
  delete env.DOMAIN_CONNECTOR_PROFILE;
  if (settings) env.DOMAIN_CONNECTOR_PROFILE = path;
  execFileSync('bun', ['build.ts', scratch], { env, stdio: 'pipe' });
  return JSON.parse(await readFile(join(scratch, 'manifest.json'), 'utf8'));
}

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'domain-connector-profile-'));
});

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

test('defaults to the neutral guided build for Namefi', async () => {
  const manifest = await build();
  expect(manifest).toMatchObject({
    name: 'Domain Connector',
    short_name: 'Domain Link',
    homepage_url: 'https://namefi.io',
    externally_connectable: { matches: ['https://namefi.io/*'] },
    background: { service_worker: 'worker.js' },
    action: { default_title: 'Connect a domain' },
  });
  expect(manifest).not.toHaveProperty('key');
  expect(await readFile(join(scratch, 'icons/48.png'))).toEqual(
    await readFile(new URL('../icons/48.png', import.meta.url)),
  );
});

test('supports explicit standard-only mode and keeps its neutral branding', async () => {
  const manifest = await build({ origin: null });
  expect(manifest).toMatchObject({
    name: 'Domain Connector',
    permissions: ['storage', 'contextMenus'],
    background: { service_worker: 'domain-connect-menu.js' },
  });
  for (const field of [
    'action',
    'externally_connectable',
    'optional_host_permissions',
  ]) {
    expect(manifest).not.toHaveProperty(field);
  }
  await expect(build({ origin: null, apps: ['resend'] })).rejects.toThrow(
    'Guided setup options require a DNS dashboard origin',
  );
});

test('supports sparse brand and origin overrides independently', async () => {
  const named = await build({
    name: 'Example DNS Connector',
    shortName: 'Example DNS',
  });
  expect(named).toMatchObject({
    name: 'Example DNS Connector',
    short_name: 'Example DNS',
    homepage_url: 'https://namefi.io',
  });
  const alternate = await build({ origin: 'https://dns.example' });
  expect(alternate).toMatchObject({
    name: 'Domain Connector',
    homepage_url: 'https://dns.example',
    externally_connectable: { matches: ['https://dns.example/*'] },
  });
  expect(await readFile(join(scratch, 'worker.js'), 'utf8')).not.toContain(
    'namefi.io',
  );
});

test('builds the given QA identity and artwork and restores neutral artwork on rebuild', async () => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = publicKey
    .export({ type: 'spki', format: 'der' })
    .toString('base64');
  const icons = Object.fromEntries(
    sizes.map((size) => [size, fixturePng(size).toString('base64')]),
  );
  const branded = await build({ ...profile, icons, publicKey: key });
  expect(branded.key).toBe(key);
  expect(branded.icons).toEqual(
    Object.fromEntries(sizes.map((size) => [size, `icons/${size}.png`])),
  );
  expect(branded.action.default_icon).toEqual({
    16: 'icons/16.png',
    32: 'icons/32.png',
  });
  for (const size of sizes) {
    expect(await readFile(join(scratch, `icons/${size}.png`), 'base64')).toBe(
      icons[size],
    );
  }
  const unbranded = await build(profile);
  expect(unbranded).not.toHaveProperty('key');
  expect(unbranded.icons).toEqual(branded.icons);
  for (const size of sizes) {
    expect(await readFile(join(scratch, `icons/${size}.png`))).toEqual(
      await readFile(new URL(`../icons/${size}.png`, import.meta.url)),
    );
  }
});

test('rejects a malformed key, an incomplete icon set, and incorrect dimensions', async () => {
  await expect(build({ ...profile, publicKey: 'not-a-key' })).rejects.toThrow(
    'Base64-encoded DER public key',
  );
  const icon = fixturePng(16).toString('base64');
  await expect(build({ ...profile, icons: { 16: icon } })).rejects.toThrow(
    'Provide all four icon sizes',
  );
  const icons = Object.fromEntries(sizes.map((size) => [size, icon]));
  await expect(build({ ...profile, icons })).rejects.toThrow(
    'The 32px icon must be',
  );
});

test('rejects an output symlink before copying any build files', async () => {
  const destination = join(scratch, 'original.txt');
  await writeFile(destination, 'original');
  await symlink(destination, join(scratch, 'manifest.json'));
  await expect(build()).rejects.toThrow('unexpected entry at "manifest.json"');
  expect(await readFile(destination, 'utf8')).toBe('original');
});
