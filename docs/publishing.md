# Publish to the Chrome Web Store

Run the [release workflow](../.github/workflows/release-chrome-extension.yml) from `main`. Choose `dev` for the beta item or `prod` for the production item.

- **Check** builds the ZIP twice, compares the bytes, and reads the Store item with a read-only token.
- **Submit** uploads a higher manifest version for staged review. Publish it from the Store dashboard after approval.
- **Release** uploads a higher manifest version for review and publication on approval.

The run shows the source commit, version, and SHA-256. The Store ZIP is built in the release job, using the same packaging script as public CI. To rebuild it, use the run's source commit, version, and full build profile, including any guided routes, app list, and icon assets.

## Release environments

Restrict `chrome-extension-dev` and `chrome-extension-prod` to the `main` branch. Put the release configuration in the protected GitHub environment for each lane. The workflow loads these settings from environment secrets to keep the deployed profile and project identifiers out of the public checkout.

| Secret | Value |
| --- | --- |
| `DOMAIN_CONNECTOR_PROFILE` | JSON build profile for the lane. Use the same profile the guided web app expects. |
| `CHROME_WEB_STORE_ITEM_ID` | Existing Chrome Web Store item for the lane. |
| `CHROME_WEB_STORE_PUBLISHER_ID` | Chrome Web Store API publisher. |
| `CHROME_WEB_STORE_SERVICE_ACCOUNT` | Google service account linked to the publisher. |
| `CHROME_WEB_STORE_WORKLOAD_IDENTITY_PROVIDER` | Google Workload Identity Federation provider for the release workflow. |

The [guided bridge guide](guided-bridge.md) describes the release profile. Store profiles use a deployed HTTPS origin and the Chrome Web Store listing supplies the extension identity. The optional `publicKey` belongs in the configuration for an unpacked build. The release job obtains a short-lived access token through Workload Identity Federation. Keep the federation restriction scoped to this repository's numeric ID, the release workflow on `main`, and the two release environments. See [GitHub environment protection](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) and [Google federation for deployment pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
