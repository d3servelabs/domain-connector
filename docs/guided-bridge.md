# Integrate guided setup

The guided bridge connects a DNS dashboard to a supported app dashboard in Chrome. The DNS provider authenticates the user, lets the user choose a zone and address they control, and reviews and publishes DNS changes with the user’s approval. With dashboard consent and Chrome site access, the extension uses the user’s signed-in app tab to find DNS requirements and, where supported, add or configure the selected address in the app. Standard Domain Connect links use a separate flow that works without a guided build. [Standard Domain Connect integration](provider-integration.md)

## Configure the DNS dashboard

The default build trusts `https://namefi.io` for guided setup. For another DNS dashboard, set `origin` to its trusted, exact origin, including the port if present. Send bridge messages from top-level pages on that origin. Overrides that omit `origin` inherit Namefi. [Build profiles](../README.md#build-profiles)

The extension uses the profile’s full `name` in guided setup and the app dashboard indicator. The optional `icons` field replaces the generic PNG artwork for Chrome and the guided consent screen. [Branding options](../README.md#build-with-guided-setup)

| Profile or route | Default | What the DNS dashboard serves |
| --- | --- | --- |
| `homePath` | `/domains` | Landing page opened by the toolbar action outside a supported app origin. |
| `${reviewBasePath}/start` | `/domains/connect/start` | Select a supported app, launch setup, and track progress. |
| `${reviewBasePath}/${appId}` | `/domains/connect/${appId}` | Review the current app state and proposed DNS records for each enabled app. |

Set `reviewBasePath` to change the start and review route prefix together. Use a leading slash, segments made of letters, digits, hyphens, or underscores, and no trailing slash, query string, or fragment. `homePath` also accepts `/`. Keep the profile and web app routes aligned. Serve the default paths for installations built with those paths.

Use the optional `apps` array to enable only the apps with DNS dashboard review pages. Provide one or more distinct supported app IDs. Omitting `apps` enables every supported app. The profile in the README enables only Resend. Its DNS dashboard serves `/connect/apps/start` and `/connect/apps/resend`, plus the default `/domains` landing page. Chrome dashboard permissions, toolbar recognition, start and review routing, and the reported capabilities are scoped to the enabled apps. [Supported app IDs](../src/bridge/browser-connection-providers.ts)

## Start setup

Use the configured extension ID with `chrome.runtime.sendMessage(extensionId, message)` from the start page. Use `browserConnectionLauncherPath` and `browserConnectionReviewPath` to generate the routes. The helpers, v1 message types, and parsers are in the [bridge sources](../src/bridge/browser-extension-bridge.ts).

1. Send `{ action: 'capabilities', version: 1 }`. Use `providers` to decide which apps to offer. For non-Vercel starts, `hostnameProviders` advertises support for a selected hostname. For a selected zone apex, also check `apexProviders`. Older extensions may omit either list. If a required list is absent or excludes the app, omit the top-level `hostname` and guide the user through selecting or adding the address in the app dashboard.
2. Send `{ action: 'start', version: 1, provider, zoneName }` with the app-specific fields below. `provider` is the app ID, such as `render`, and `zoneName` is the DNS zone selected by the user. Use lowercase ASCII DNS names, including A-label form for internationalized names.
   - **Vercel** requires `website: { hostname, redirectFrom? }`. Choose the apex or a hostname one label beneath it. To redirect `www.example.com` to `example.com`, set `hostname` to `example.com` and `redirectFrom` to `www.example.com`. Swap the two values for the reverse redirect. For compatibility with older extension builds, also send `website.zoneName` equal to the top-level `zoneName`.
   - **Other apps** accept an optional top-level `hostname` when the extension advertises the corresponding capability. Supply an address in the selected zone. The app can ask the user to finish setup in its dashboard.
3. Keep the `launchId` from a successful start in the initiating tab. Poll there with `{ action: 'launch-status', version: 1, launchId }` while setup is pending. When an `ok: true` reply includes `reviewPath`, check it with `parseBrowserConnectionReviewPath(reviewPath, expectedPath, { extension: extensionId, attemptId: launchId })`, using the selected app’s review route as `expectedPath`. If it passes, stop polling and navigate the same tab to the returned path, preserving its fragment. With `needsProviderInput: true`, prompt the user to continue in the app tab. `focus-launch` brings that tab forward and `cancel-launch` discards the attempt. Both use the same `version` and `launchId`.

If the extension is unavailable or the launch cannot continue, offer the regular DNS setup flow. Stop polling if the attempt expires or the extension reports a lost binding or interruption. Prompt the user to restart or return to the original app tab as appropriate.

## Review DNS changes

The app’s review URL includes the following fragment fields. Read the fragment in the browser, including when moving from the start page to the review route.

| Fragment field | How to use it |
| --- | --- |
| `extension` | Extension ID for `chrome.runtime.sendMessage`. Check that it matches a configured extension ID before sending a message. |
| `attempt` | Opaque binding ID sent as `attemptId` in review messages. |
| `providerTab` | App dashboard tab ID sent as a number in `providerTabId`. |

Older versions may also send `zone` in the fragment. Ignore it and use the zone from the DNS provider’s own selection. For setup started from the app toolbar, ask the user to choose or confirm an authorized zone. Match it against the app hostnames the adapter returns when available. With a missing or invalid fragment or an unexpected extension ID, send the user back to an app dashboard or the start page.

Send `action`, `version: 1`, `attemptId`, and `providerTabId` with the selected adapter’s typed payload. The review route identifies the app. Use `inspect` to read the current dashboard and `focus` to bring the app tab forward. Read the binding with `parseBrowserConnectionReviewFragment(location.hash)` and check its extension ID before inspecting the app.

```js
const reply = await chrome.runtime.sendMessage(binding.extension, {
  action: 'inspect',
  version: 1,
  attemptId: binding.attemptId,
  providerTabId: binding.providerTabId,
});
```

The adapter contracts define replies and app-specific commands. A successful inspection can still have pending or unavailable records. [Vercel](../src/bridge/browser-connection/vercel.ts) · [Resend](../src/bridge/browser-connection/resend.ts) · [Render](../src/bridge/browser-connection/render.ts) · [Hosted sites](../src/bridge/browser-connection/hosted-site.ts)

The extension binds the attempt to the review tab and the selected app tab. It can reject requests as `expired`, `wrong-tab`, `busy`, or `interrupted` as the tabs or dashboard state change.

Use the reply to show the captured records and their current status. Confirm the selected hostname and records with the DNS provider’s own authorization and validation before applying changes. A successful bridge reply reports an operation or observation on the app side. Show DNS publication and verification status using the DNS provider’s own results.
