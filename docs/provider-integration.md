# Integrate a DNS provider

If your DNS provider already supports synchronous Domain Connect and the service’s template, the extension can use your existing apply links. There is no extension registration step or dashboard selector to maintain.

## DNS providers

1. Publish `_domainconnect` discovery for the zones you host. Expose the settings endpoint with `urlAPI` and the HTTPS `urlSyncUX` prefix. See [DNS provider discovery](https://datatracker.ietf.org/doc/html/draft-ietf-dconn-domainconnect#section-7).
2. Onboard the service’s template and expose its support through the template query endpoint. The service and template IDs in the apply link must match the onboarded template. See [query supported template](https://datatracker.ietf.org/doc/html/draft-ietf-dconn-domainconnect#section-8.2).
3. Implement the synchronous apply URL under `urlSyncUX`. Authenticate the user, confirm they control the zone, validate the template and request signature when required, show the proposed records, and apply them only after the user approves. Return the result to the service when the apply link includes a valid callback. See [synchronous flow](https://datatracker.ietf.org/doc/html/draft-ietf-dconn-domainconnect#section-8.3).

## Services that publish apply links

Discover the zone’s provider, check template support, and create the apply URL using the provider’s `urlSyncUX`, the service’s template IDs, the target zone, and the template’s variables. If the provider requires a signed request, sign it on your server and publish the corresponding public key in DNS as specified by Domain Connect. Render the completed URL as a normal HTTPS link so users can use the native flow directly or choose **Review Domain Connect link** from Chrome’s context menu.

This example shows the URL structure for a fictional unsigned template. The `/connect` prefix comes from the example provider’s `urlSyncUX`.

```html
<a href="https://dns-provider.example/connect/v2/domainTemplates/providers/site.example/services/web/apply?domain=example.com&amp;host=www">
  Connect domain
</a>
```

The extension displays the destination, zone, and selected subdomain when the link specifies one. Links with a callback stay in the service tab to preserve its session state. Links without a callback open in a separate tab so the provider can close it on completion. Both paths preserve query parameter order and escaping for signed URLs. The provider handles the same approval screen it shows for a direct visit, and the service verifies the DNS records after approval. See [getting started with Domain Connect](https://www.domainconnect.org/getting-started) and [verification](https://datatracker.ietf.org/doc/html/draft-ietf-dconn-domainconnect#section-8.4).

## Test against your provider

1. [Load an unpacked build](../README.md#develop) and use a test zone you control with an onboarded template.
2. Open the service page with a completed apply link. Right-click it and choose **Review Domain Connect link**. Confirm that the extension displays the expected destination, zone, and any selected subdomain.
3. Continue to the provider. Check that the signed request passes, if required, and that your provider displays the intended records before approval. Reject a request and confirm that the zone stays as it was. Repeat with approval, verify the resulting DNS, and check the callback if configured or the provider’s completion page otherwise.

This path needs a synchronous apply link presented as an anchor. If a service uses redirect-only buttons, expose the same apply URL as a link. If the provider supports only asynchronous OAuth on the zone, the service should use that provider’s OAuth flow directly. If the provider lacks the requested template, the service can onboard it or offer manual DNS setup. DNS providers can also integrate guided setup for supported apps. [Guided bridge integration](guided-bridge.md)
