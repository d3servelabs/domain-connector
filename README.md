# Domain Connector for Chrome

Connect a domain to a website or email service. The extension supports standard Domain Connect links from any DNS provider that offers synchronous approval for the requested template. A guided build can also connect domains through supported app dashboards.

## Use the extension

- **Domain Connect.** Right-click a service’s **Connect domain** link and choose **Review Domain Connect link**. Check the domain and destination, then continue to your DNS provider to sign in and approve the changes. See the [provider integration guide](docs/provider-integration.md).
- **Guided setup.** Choose **Connect an app** in your DNS dashboard, or open a supported app’s domain settings and click the toolbar action. Chrome asks for dashboard access as needed. An on-page indicator appears while the extension operates the app dashboard. Your DNS provider shows the DNS changes for approval before publishing. See the [guided bridge integration guide](docs/guided-bridge.md).

The guided dashboards are Cloudflare Pages, GitHub Pages, GitLab Pages, Netlify, Render, Resend, and Vercel.

## Develop

Use the Bun and Node versions in [`.bun-version`](.bun-version) and [`.nvmrc`](.nvmrc).

```sh
bun install --frozen-lockfile
bun run check
bun run typecheck
bun run test
bun run build
```

Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked** with `dist/`. The default build supports standard Domain Connect links. Reload an unpacked build in Chrome after rebuilding it.

On Linux, install `xvfb`, `xauth`, and `xdotool`, then run the browser fixture. It checks the default build and a guided build with a temporary profile, local dashboards, and a simulated DNS provider.

```sh
bunx --no-install playwright install --with-deps chromium
bun run test:browser
```

## Build with guided setup

Set `DOMAIN_CONNECTOR_PROFILE` to the path to a JSON file outside the checkout. Supply the exact DNS dashboard origin that will send bridge messages and the display strings for the Chrome manifest. The extension also uses `shortName` in its guided setup UI.

```json
{
  "origin": "https://dns.example",
  "name": "Domain Connector for Example DNS",
  "shortName": "Example DNS",
  "description": "Connect a domain from Example DNS to Resend.",
  "actionTitle": "Connect a domain",
  "reviewBasePath": "/connect/apps",
  "apps": ["resend"]
}
```

Use an HTTPS origin for deployed frontends. For a stable unpacked Chrome extension ID, include `publicKey` as a Base64-encoded DER SubjectPublicKeyInfo public key.

To supply branding, set `icons` to an object mapping `"16"`, `"32"`, `"48"`, and `"128"` to Base64-encoded PNGs at those pixel sizes. Chrome uses its default extension icon when `icons` is omitted. Supplied artwork ships in the extension and is public.

The DNS dashboard serves the guided start and review pages under `/domains/connect` by default. Set `reviewBasePath` and `homePath` to use different routes. Set `apps` to enable only the apps your DNS dashboard supports. Omitting `apps` enables all supported apps. See the [guided bridge route contract](docs/guided-bridge.md#configure-the-dns-dashboard).

```sh
DOMAIN_CONNECTOR_PROFILE=/path/to/profile.json bun run build
```

## Reproduce a ZIP

On each PR and push to `main`, [CI](.github/workflows/ci.yml) tests the extension, builds the default Domain Connect ZIP twice, compares the ZIP bytes, and uploads the ZIP. Each run summary shows the source commit and SHA-256. Rebuild from the same commit, manifest version, and pinned Bun version. Packaging also requires Python 3.

```sh
bun run package /tmp/domain-connector.zip
sha256sum /tmp/domain-connector.zip
```

The manifest version defaults to `package.json`. Set `DOMAIN_CONNECTOR_VERSION` to match a CI run built with an explicit version. To package a guided build, set `DOMAIN_CONNECTOR_PROFILE` as for an unpacked build. The ZIP starts from a fresh build and has fixed file metadata. Chrome Web Store package signing happens after upload.

Maintainers use this repository's [Chrome Web Store release workflow](docs/publishing.md) for official releases.

## Code layout

- `src/domain-connect*.ts` handles standard synchronous links. The extension opens the provider’s consent page after a user click. The provider owns DNS changes and the service verifies them.
- `src/worker.ts` binds guided setup to an app tab and a DNS dashboard tab. `src/providers/` contains the dashboard adapters and `src/browser.ts` runs their scripts with the shared indicator.
- `src/bridge/` contains the portable v1 contract for DNS dashboard integrations. Keep older installed extensions in mind when changing the contract.

The code is available under the [MIT License](LICENSE).
