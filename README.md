# Domain Connector for Chrome

Connect a domain to a website or email service. The extension supports standard Domain Connect links from any DNS provider that offers synchronous approval for the requested template. The default build also offers guided setup through Namefi for supported app dashboards.

## Use the extension

- **Domain Connect.** Right-click a service’s **Connect domain** link and choose **Review Domain Connect link**. Check the domain and destination, then continue to your DNS provider to sign in and approve the changes. See the [provider integration guide](docs/provider-integration.md).
- **Guided setup.** Choose **Connect an app** in Namefi or your configured DNS dashboard, or open a supported app’s domain settings and click the toolbar action. Chrome asks for dashboard access as needed. An on-page indicator appears while the extension operates the app dashboard. Your DNS provider shows the DNS changes for approval before publishing. See the [guided bridge integration guide](docs/guided-bridge.md).

The guided dashboards are Cloudflare Pages, GitHub Pages, GitLab Pages, Netlify, Render, Resend, and Vercel.

On a Short.io domain dashboard, the toolbar action opens Short.io’s Domain Connect confirmation. Confirm in Short.io, then approve the DNS changes with your DNS provider.

## Develop

Use the Bun and Node versions in [`.bun-version`](.bun-version) and [`.nvmrc`](.nvmrc).

```sh
bun install --frozen-lockfile
bun run check
bun run typecheck
bun run test
bun run build
```

Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked** with `dist/`. Reload an unpacked build in Chrome after rebuilding it. Guided setup also requires the DNS dashboard to recognize the installed extension ID. Use a configured QA build or a local dashboard that accepts the unpacked ID when testing guided setup.

On Linux, install `xvfb`, `xauth`, and `xdotool`, then run the browser fixture. It checks standard Domain Connect and guided setup with local dashboards and a simulated DNS provider.

```sh
bunx --no-install playwright install --with-deps chromium
bun run test:browser
```

## Build profiles

By default, `bun run build` and `bun run package` use **Domain Connector** as the Chrome name, **Domain Link** as the short name, and `https://namefi.io` for guided setup. Standard Domain Connect works alongside it. [Build defaults](build.defaults.json)

### Build with guided setup

Set `DOMAIN_CONNECTOR_PROFILE` to the path to a JSON file that overrides only the settings you want to change. Set `name`, `shortName`, `description`, `actionTitle`, or `icons` as needed to change the branding. For example, `{"name":"Domain Connector Preview"}` changes the full name and keeps Namefi as the guided integration. The extension uses `name` in its guided setup UI and Chrome uses `shortName` as the compact label.

To integrate another DNS dashboard, supply its exact origin. This example enables only Resend.

```json
{
  "origin": "https://dns.example",
  "reviewBasePath": "/connect/apps",
  "apps": ["resend"]
}
```

Use an HTTPS origin for deployed frontends. Local development also supports HTTP on `localhost` and its subdomains. For a stable unpacked Chrome extension ID, include `publicKey` as a Base64-encoded DER SubjectPublicKeyInfo public key.

To override the bundled generic icons, set `icons` to an object mapping `"16"`, `"32"`, `"48"`, and `"128"` to Base64-encoded PNGs at those pixel sizes. Supplied artwork ships in the extension and is public.

The DNS dashboard serves the guided start and review pages under `/domains/connect` by default. Set `reviewBasePath` and `homePath` to use different routes. Set `apps` to enable only the apps your DNS dashboard supports. Omitting `apps` enables all supported apps. See the [guided bridge route contract](docs/guided-bridge.md#configure-the-dns-dashboard).

```sh
DOMAIN_CONNECTOR_PROFILE=/path/to/profile.json bun run build
```

### Standard Domain Connect only

Use the [standard profile](profiles/standard.json), which sets `origin` to `null`. It includes the link review context menu and needs only the `contextMenus` and `storage` permissions. It omits the guided toolbar action and DNS dashboard bridge.

```sh
DOMAIN_CONNECTOR_PROFILE=profiles/standard.json bun run build
DOMAIN_CONNECTOR_PROFILE=profiles/standard.json bun run package /tmp/domain-connector-standard.zip
```

## Reproduce a ZIP

On each PR and push to `main`, CI tests the extension, builds the default ZIP twice, compares the bytes, and uploads the ZIP. Each run summary shows the source commit and SHA-256. Rebuild from the same commit, manifest version, and pinned Bun version. Packaging also requires Python 3. [CI workflow](.github/workflows/ci.yml)

```sh
bun run package /tmp/domain-connector.zip
sha256sum /tmp/domain-connector.zip
```

The manifest version defaults to `package.json`. Set `DOMAIN_CONNECTOR_VERSION` to match a CI run built with an explicit version. Packaging uses the same profile settings as the unpacked build. The ZIP starts from a fresh build and has fixed file metadata.

Maintainers use this repository's [Chrome Web Store release workflow](docs/publishing.md) for official releases.

## Code layout

- `src/domain-connect*.ts` handles standard synchronous links. The extension opens the provider’s consent page after a user click. The provider owns DNS changes and the service verifies them.
- `src/worker.ts` binds guided setup to an app tab and a DNS dashboard tab. `src/providers/` contains the dashboard adapters and `src/browser.ts` runs their scripts with the shared indicator.
- `src/bridge/` contains the portable v1 contract for DNS dashboard integrations. Keep older installed extensions in mind when changing the contract.

The code is available under the [MIT License](LICENSE).
