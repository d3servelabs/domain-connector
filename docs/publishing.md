# Publish to the Chrome Web Store

Run the [release workflow](../.github/workflows/release-chrome-extension.yml) from `main`. Choose `dev` for the beta item or `prod` for the production item.

- **Check** builds the ZIP twice, compares the bytes, and reads the Store item with a read-only token.
- **Submit** uploads a higher manifest version for staged review. Publish it from the Store dashboard after approval.
- **Release** uploads a higher manifest version for review and publication on approval.

The run shows the source commit, version, and SHA-256. The Store ZIP is built in the release job, using the same packaging script as public CI. To rebuild the upload ZIP, use the run's source commit and version with the extension manifest values for `homepage_url`, `name`, `short_name`, `description`, and `action.default_title`.

## Release environments

Restrict `chrome-extension-dev` and `chrome-extension-prod` to the `main` branch. In each environment, configure these secrets.

| Secret | Value |
| --- | --- |
| `DOMAIN_CONNECTOR_PROFILE` | JSON build profile for the lane. Use the same profile the guided web app expects. |
| `CHROME_WEB_STORE_ITEM_ID` | Existing Chrome Web Store item for the lane. |
| `CHROME_WEB_STORE_PUBLISHER_ID` | Chrome Web Store API publisher. |
| `CHROME_WEB_STORE_SERVICE_ACCOUNT` | Google service account linked to the publisher. |
| `CHROME_WEB_STORE_WORKLOAD_IDENTITY_PROVIDER` | Google Workload Identity Federation provider for the release workflow. |

The release profile supplies `origin`, `name`, `shortName`, `description`, and `actionTitle`. Preview profiles and their unpacked manifest identity belong in the private QA build. Keep the Google federation restriction scoped to this repository's numeric ID, the release workflow on `main`, and the two release environments. See [GitHub environment protection](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) and [Google federation for deployment pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
