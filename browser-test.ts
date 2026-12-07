import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  chromium,
  type BrowserContext,
  type Page,
  type Worker,
} from 'playwright';
import defaults from './build.defaults.json';
import type { HostedSiteBridgeReply } from './src/bridge/browser-connection/hosted-site';
import {
  type BrowserConnectionCapabilities,
  browserConnectionCapabilitiesCommand,
  type BrowserConnectionLaunchCommand,
  type BrowserConnectionLaunchReply,
  type BrowserConnectionReviewHandoffCommand,
  type BrowserConnectionStartCommand,
  type BrowserConnectionStartReply,
  browserConnectionLauncherPath,
  browserConnectionStartPath,
  browserConnectionReviewPath,
  parseBrowserConnectionReviewFragment,
  type RenderBridgeCommand,
  type RenderBridgeReply,
  type ResendBridgeCommand,
  type ResendBridgeReply,
  type VercelBridgeCommand,
  type VercelBridgeReply,
} from './src/bridge/browser-extension-bridge';
import {
  browserConnectionProviders,
  type HostedSiteProvider,
} from './src/bridge/browser-connection-providers';
import type { chrome as extensionChrome } from './src/browser';
import { domainConnectReviewKey } from './src/domain-connect';

type WorkerGlobals = typeof globalThis & { chrome: typeof extensionChrome };

const exec = promisify(execFile);
const scratch = await mkdtemp(resolve(tmpdir(), 'domain-connector-chrome-'));
const zoneName = 'lab.example';
const hostname = `try.${zoneName}`;
const target = 'fixture-do-not-use.vercel-dns-99999.net.';
const route = '/fixture-team/fixture-landing/settings/domains';
const websiteProject = '/fixture-team/website';
const websiteRoute = `${websiteProject}/settings/domains`;
const legacyWebsiteRoute = '/fixture-team/legacy/settings/domains';
const apexWebsiteRoute = '/fixture-team/apex/settings/domains';
const www = `www.${zoneName}`;
const apexAddress = '192.0.2.21';
// Netlify documents this fallback for standard-network apex setup.
const netlifyApexAddress = '75.2.60.5';
const websiteAttachments = new Map<
  string,
  { primary: string; redirectFrom?: string }
>();
const resendId = '10000000-0000-4000-8000-000000000001';
const resendRoute = `/domains/add/${resendId}`;
const renderId = 'srv-00000000000000000001';
const renderProject = `/web/${renderId}`;
const renderRoute = `${renderProject}/settings`;
const otherRenderRoute = '/static/srv-00000000000000000002/settings';
const renderTarget = 'fixture-do-not-use.onrender.com';
let githubHostnameSetup = false;
let gitLabHostnameSetup = false;
let netlifyApexSetup = false;
let gitLabSubmissions = 0;
type HostedSiteFixture = {
  provider: HostedSiteProvider;
  path: string;
  siteId: string;
  target: string;
  verified: boolean;
  verification?: string;
  settings: string;
};

const cloudflareAccount = '00000000000000000000000000000001';
const gitlabPath = `/group/project/pages/domains/${hostname}`;
const gitlabVerification = '00000000000000000000000000000002';
const hostedSites: readonly HostedSiteFixture[] = [
  {
    provider: 'netlify',
    path: '/projects/fixture-do-not-use/domain-management',
    siteId: 'fixture-do-not-use',
    target: 'fixture-do-not-use.netlify.app',
    verified: false,
    settings: `
      <section><h2>Production domains</h2><ul>
        <li><a href="https://fixture-do-not-use.netlify.app/">fixture-do-not-use.netlify.app</a><p>Netlify subdomain</p><button>Options</button></li>
        <li><a class="placeholder" href="https://${hostname}/">${hostname}</a><p>Domain alias</p><button onclick="document.querySelector('dialog').showModal()">Pending DNS verification</button><button>Options</button></li>
      </ul></section>
      <dialog aria-labelledby="netlify-dns-title"><h2 id="netlify-dns-title">Pending External DNS verification</h2>
        <p>Add a CNAME record for try that points to fixture-do-not-use.netlify.app.</p>
        <pre>try CNAME fixture-do-not-use.netlify.app.</pre>
        <button onclick="
          const dialog = this.closest('dialog');
          dialog.dataset.dismissed = 'true';
          dialog.close();
        ">Close</button>
      </dialog>`,
  },
  {
    provider: 'github-pages',
    path: '/fixture-do-not-use/fixture/settings/pages',
    siteId: 'fixture-do-not-use/fixture',
    target: 'fixture-do-not-use.github.io',
    verified: true,
    settings: `
      <h1>GitHub Pages</h1><section class="js-pages-domain-status"><h2>Custom domain</h2>
        <form action="/fixture-do-not-use/fixture/settings/pages/cname">
          <p>Custom domains allow you to serve your site from a domain other than <code>fixture-do-not-use.github.io</code>.</p>
          <input type="text" id="pages-cname-field" name="cname" value="${hostname}">
          <button>Save</button><input type="submit" value="Remove">
        </form>
        <p>DNS check successful</p>
      </section>`,
  },
  {
    provider: 'cloudflare-pages',
    path: `/${cloudflareAccount}/pages/view/fixture-do-not-use/domains`,
    siteId: `${cloudflareAccount}/fixture-do-not-use`,
    target: 'fixture-do-not-use.pages.dev',
    verified: false,
    settings: `
      <h2>CNAME setup</h2>
      <p>Add a CNAME record at your DNS provider to point <strong>${hostname}</strong> to your project’s site on Cloudflare.</p>
      <p>Add the following CNAME record:</p>
      <p>Name</p><div>
        <span>try</span><button aria-label="Copy to clipboard"></button><span aria-live="polite"></span>
      </div>
      <p>Target</p><div>
        <span>fixture-do-not-use.pages.dev</span><button aria-label="Copy to clipboard"></button><span aria-live="polite"></span>
      </div>
      <button>Check DNS records</button>`,
  },
  {
    provider: 'gitlab-pages',
    path: gitlabPath,
    siteId: 'group/project',
    target: 'fixture-do-not-use.gitlab.io',
    verified: false,
    verification: gitlabVerification,
    settings: `
      <h1>Pages Domain</h1><form class="fieldset-form" action="${gitlabPath}">
        <div class="form-group"><a href="http://${hostname}">http://${hostname}</a></div>
        <div class="form-group"><label for="domain_dns">DNS</label>
          <input id="domain_dns" readonly value="${hostname} ALIAS fixture-do-not-use.gitlab.io.">
        </div><div class="form-group"><label for="domain_verification">Verification status</label>
          <span class="gl-badge"><span class="gl-badge-content">Unverified</span></span>
          <input id="domain_verification" readonly value="_gitlab-pages-verification-code.${hostname} TXT gitlab-pages-verification-code=${gitlabVerification}">
        </div>
      </form>`,
  },
];

const hostedOrigin = (site: HostedSiteFixture, port: number) =>
  `http://${site.provider}.localhost:${port}`;

function netlifyApexFixture({ path, target }: HostedSiteFixture, url?: string) {
  if (url !== path) return `<a href="${path}">Project domains</a>`;
  const defaultDomain = `<div><a href="https://${target}/">${target}</a><p>Netlify subdomain</p><button>Options</button></div>`;
  const setup = `<h2>Add your existing custom domain to your project</h2>
    <form><label>Custom domain or subdomain <input type="text" name="domain"></label>
      <p hidden>${zoneName} found! To connect it to your site, update your DNS records at your registrar.</p>
      <button type="submit">Verify</button>
    </form>`;
  const pending =
    '<button onclick="document.querySelector(\'dialog\').showModal()">Pending DNS verification</button>';
  const saved = `<section><h2>Production domains</h2>${defaultDomain}
    <div><a>${zoneName}</a><p>Primary domain</p>${pending}<button>Options</button></div>
    <div><a>${www}</a><p>Redirects automatically to primary domain</p>${pending}<button>Options</button></div>
    <dialog><h2>Pending External DNS verification</h2><pre>${zoneName} A ${netlifyApexAddress}</pre></dialog>
  </section>`;
  return `<section aria-labelledby="card-title-Production-domains">
    <h2 id="card-title-Production-domains">Production domains</h2>${defaultDomain}
    <button id="add" type="button" onclick="document.querySelector('#owned').hidden = false">Add a domain</button>
    <button id="owned" type="button" hidden>Add a domain you already own</button>
  </section>
  <script>document.querySelector('#owned').onclick = () => {
    const main = document.querySelector('main');
    history.pushState({}, '', ${JSON.stringify(`${path}/setup`)});
    main.innerHTML = ${JSON.stringify(setup)};
    main.querySelector('form').onsubmit = (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (form.elements.domain.value !== ${JSON.stringify(zoneName)}) throw new Error('Unexpected Netlify apex');
      if (event.submitter.textContent === 'Verify') {
        form.querySelector('p').hidden = false;
        event.submitter.textContent = 'Add domain';
        return;
      }
      document.body.dataset.saves = String(Number(document.body.dataset.saves ?? 0) + 1);
      history.replaceState({}, '', ${JSON.stringify(`${path}#production-domains`)});
      main.innerHTML = ${JSON.stringify(saved)};
    };
  };</script>`;
}

let writes = 0;
let attachedHostname = '';
let refreshes = 0;
let ready = false;
let certificateReady = false;
let attached = false;
function websiteFixture(path: string) {
  const connection = websiteAttachments.get(path);
  if (connection) {
    const card = (owner: string, redirectTo?: string) => {
      const record =
        owner === zoneName
          ? `<tr><td>A</td><td>@</td><td>${apexAddress}</td></tr>`
          : `<tr><td>CNAME</td><td>www</td><td>${target}</td></tr>`;
      return `<article><h3>${owner}</h3>
        <button aria-label="Invalid Configuration for ${owner}">Invalid Configuration</button>
        ${redirectTo ? `<p>Redirects to <a href="https://${redirectTo}">${redirectTo}</a></p>` : '<span>Production</span>'}
        <button>Edit</button>
        <table><tr><th>Type</th><th>Name</th><th>Value</th></tr>${record}</table>
      </article>`;
    };
    return `<!doctype html><main><h1>Domains</h1>${card(connection.primary)}
      ${connection.redirectFrom ? card(connection.redirectFrom, connection.primary) : ''}
    </main>`;
  }

  const legacy = path === legacyWebsiteRoute;
  return `<!doctype html><main>
    <h1>Domains</h1><button id="add">Add Existing</button>
    <section id="form" role="dialog" hidden><h2>${legacy ? 'Configure Domain' : 'Add Domains'}</h2>
      <form method="POST" action="${path}">
        <input name="hostname" role="searchbox" placeholder="example.com">
        <span id="companion"></span>
        ${legacy ? '' : '<select aria-label="Environments"><option selected>Production</option></select>'}
        <button type="submit" disabled>Add Domain</button>
      </form>
    </section>
    <section id="confirm" role="dialog" hidden><h2>Add Domain</h2><p>${zoneName}</p>
      <form method="POST" action="${path}">
        <input type="hidden" name="hostname" value="${zoneName}">
        <label><input type="radio" name="mode" value="www" checked>Add ${www} and redirect ${zoneName} to it <span>Recommended</span></label>
        <label><input type="radio" name="mode" value="apex-redirect">Add ${zoneName} and redirect ${www} to it</label>
        <label><input type="radio" name="mode" value="apex">Add ${zoneName}</label>
        <button>Add</button>
      </form>
    </section>
    <script>
      const form = document.querySelector('#form');
      const legacy = ${legacy};
      const root = ${JSON.stringify(zoneName)};
      document.querySelector('#add').onclick = event => {
        form.hidden = false;
        event.target.hidden = true;
      };
      form.querySelector('input').oninput = ({target}) => {
        form.querySelector('button').disabled = !target.value;
        if (!legacy && target.value === root) {
          document.querySelector('#companion').innerHTML = '<label><input type="checkbox" name="mode" value="www" checked>Redirect apex domains to www</label>';
        }
      };
      form.querySelector('form').onsubmit = event => {
        if (!legacy) return;
        event.preventDefault();
        form.hidden = true;
        document.querySelector('#confirm').hidden = false;
      };
    </script>
  </main>`;
}

function resendFixture(path?: string) {
  const overview = `/domains/${resendId}?tab=overview`;
  if (path === '/domains')
    return `<!doctype html><main><h1>Domains</h1><table><tbody><tr><td><a href="${overview}">${hostname}</a></td></tr></tbody></table></main>`;
  if (path === overview)
    return `<!doctype html><main><h1>${hostname}</h1><a href="${resendRoute}">Records</a></main>`;
  const key = `p=${'AbC'.repeat(55)}`;
  return `<!doctype html><title>Resend</title><main>
      <h1>Add domain</h1><input readonly value="${hostname}"><h2>Fill in your DNS Records</h2>
      <table><thead><tr><th>Type</th><th>Host</th><th>Value</th><th>Priority</th><th>Status</th></tr></thead>
      <tbody>
        <tr><td>TXT</td><td><span role="button" aria-label="Copy resend._domainkey.try">resend._[…]try</span></td><td id="dkim"><span role="button" aria-label="Copy ${key}">p=AbC[…]AbC</span></td><td></td><td>Pending</td></tr>
        <tr><td>MX</td><td>send.try</td><td>smtp.example.net</td><td>10</td><td>Pending</td></tr>
        <tr><td>TXT</td><td>send.try</td><td>v=spf1 include:spf.example.net ~all</td><td></td><td>Pending</td></tr>
        <tr><td>TXT</td><td>_dmarc.try</td><td>v=DMARC1; p=none;</td><td></td><td>Pending</td></tr>
      </tbody></table>
      <h3>Enable Receiving</h3>
      <table><thead><tr><th>Type</th><th>Name</th><th>Content</th><th>Priority</th></tr></thead>
      <tbody><tr><td>MX</td><td>try</td><td>inbound.example.net</td><td>10</td></tr></tbody></table>
      <button id="verify">I've added the records</button>
      <script>
      document.querySelector('#verify').onclick = () => {
        document.querySelectorAll('tbody tr td:last-child').forEach(cell => cell.textContent = 'Verified');
        document.querySelector('#verify').disabled = true;
        history.replaceState(null, '', '/domains/${resendId}');
      };
      </script>
    </main>`;
}

function renderFixture(path?: string) {
  if (path === '/')
    return `<!doctype html><main><a href="${renderProject}">Website</a></main>`;
  if (path === renderProject)
    return `<!doctype html><main><a href="${renderRoute}">Settings</a></main>`;
  const link = (domain: string) => `<a href="https://${domain}/">${domain}</a>`;
  const row = `<tr hidden id="attached"><td>${link(hostname)}</td><td id="status">Waiting for DNS</td><td>Pending <button type="button" aria-label="Verify" onclick="this.hidden = true; document.querySelector('#status').textContent = 'Verified'">Verify</button></td></tr>`;
  const isCompact = path === otherRenderRoute || path?.endsWith('?compact');
  return `<!doctype html><style>th, dt { text-transform: uppercase; }</style><main>
    <section id="custom-domains" data-id="custom-domains">
      <h2>Custom Domains</h2>
      <form><h6>Render Subdomain</h6><a href="https://${renderTarget}/">https://${renderTarget}</a></form>
      ${
        isCompact
          ? `<ol><li><div>${link(hostname)}</div><dl>
              <div><dt role="columnheader">Verified Status</dt><dd role="cell">Verified</dd></div>
              <div><dt role="columnheader">Certificate Status</dt><dd role="cell">Pending</dd></div>
            </dl></li></ol>`
          : `<table><thead><tr><th><span>Name</span> <span aria-label="2 total rows">2</span></th><th>Verified Status</th><th>Certificate Status</th></tr></thead>
              <tbody><tr><td>${link('not-lab.example')}</td><td>Verified</td><td>Issued</td></tr>${row}</tbody>
             </table><button onclick="document.querySelector('dialog').showModal()">Add Custom Domain</button>
             <dialog><h2>Add Custom Domain</h2><form>
               <label>Domain name<input name="domain" placeholder="www.example.com"></label>
               <button type="submit">Add Custom Domain</button>
             </form></dialog>
             <script>document.querySelector('dialog form').onsubmit = (event) => {
               event.preventDefault();
               if (new FormData(event.currentTarget).get('domain') === ${JSON.stringify(hostname)}) {
                 document.querySelector('dialog').close();
                 document.querySelector('#attached').hidden = false;
               }
             }</script>`
      }
    </section>
  </main>`;
}

const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (request.headers.host?.startsWith('dns-dashboard.localhost:')) {
    response.end(
      '<!doctype html><title>Review in the DNS dashboard</title><main>Connection review</main>',
    );
    return;
  }
  if (request.headers.host?.startsWith('dns-fixture.localhost:')) {
    response.end('<!doctype html><title>Fixture DNS provider</title>');
    return;
  }
  if (request.headers.host?.startsWith('resend.localhost:')) {
    response.end(resendFixture(request.url));
    return;
  }
  if (request.headers.host?.startsWith('render.localhost:')) {
    response.end(renderFixture(request.url));
    return;
  }
  const hostedSite = hostedSites.find(({ provider }) =>
    request.headers.host?.startsWith(`${provider}.localhost:`),
  );
  if (hostedSite) {
    if (netlifyApexSetup && hostedSite.provider === 'netlify') {
      response.end(
        `<!doctype html><main>${netlifyApexFixture(hostedSite, request.url)}</main>`,
      );
      return;
    }
    if (gitLabHostnameSetup && hostedSite.provider === 'gitlab-pages') {
      const pages = '/group/project/pages';
      if (request.method === 'POST' && request.url === `${pages}/domains`) {
        let body = '';
        request.on('data', (data) => {
          body += String(data);
        });
        request.on('end', () => {
          const form = new URLSearchParams(body);
          if (form.get('pages_domain[domain]') !== hostname) {
            response.writeHead(422).end();
            return;
          }
          gitLabSubmissions++;
          response.writeHead(303, { Location: gitlabPath }).end();
        });
        return;
      }
      if (request.url === pages) {
        response.end(`<!doctype html><body data-page="projects:pages:show" data-project-full-path="group/project"><main>
          <div role="tablist">
            <a role="tab" id="gitlab-overview-tab" href="#overview" aria-controls="overview">Overview</a>
            <a role="tab" id="gitlab-domains-tab" href="#domains-settings" aria-controls="domains-settings">Domains &amp; settings</a>
          </div>
          <div id="overview" role="tabpanel" aria-labelledby="gitlab-overview-tab">Deployments</div>
          <div id="domains-settings" role="tabpanel" aria-labelledby="gitlab-domains-tab" hidden>
            <a href="${pages}/domains/new">Add domain</a>
          </div>
          <script>
            if (!location.hash) history.replaceState(null, '', '#overview');
            const showTab = () => {
              const domainsActive = location.hash === '#domains-settings';
              document.querySelector('#gitlab-domains-tab').setAttribute('aria-selected', String(domainsActive));
              document.querySelector('#gitlab-overview-tab').setAttribute('aria-selected', String(!domainsActive));
              document.querySelector('#domains-settings').hidden = !domainsActive;
              document.querySelector('#overview').hidden = domainsActive;
            };
            window.addEventListener('hashchange', showTab);
            showTab();
          </script>
        </main></body>`);
        return;
      }
      if (request.url === `${pages}/domains/new`) {
        response.end(`<!doctype html><main>
          <form class="fieldset-form" method="post" action="${pages}/domains">
            <input type="text" id="pages_domain_domain" name="pages_domain[domain]">
            <button type="submit">Create new domain</button>
          </form>
        </main>`);
        return;
      }
      if (request.url === '/group/project') {
        response.end(`<!doctype html><body data-page="projects:show" data-project-full-path="group/project">
          <nav data-testid="nav-container">
            <section aria-label="Deploy">
              <a data-testid="nav-item-link" href="${pages}">Pages</a>
            </section>
          </nav>
          <main><h1>Fixture project</h1></main>
        </body>`);
        return;
      }
      if (request.url !== gitlabPath) {
        response.end(
          '<!doctype html><main><a href="/group/project">Fixture project</a></main>',
        );
        return;
      }
    }
    if (githubHostnameSetup && hostedSite.provider === 'github-pages') {
      const { path } = hostedSite;
      const contents =
        request.url === '/fixture-do-not-use/fixture'
          ? '<a href="/fixture-do-not-use/fixture/settings">Settings</a>'
          : request.url === path
            ? `<section class="js-pages-domain-status">
                <form method="post" action="${path}/cname">
                  <p><code>fixture-do-not-use.github.io</code></p>
                  <input type="text" id="pages-cname-field" name="cname">
                  <button type="submit" disabled>Save</button>
                  <input type="submit" value="Remove" disabled>
                </form>
              </section>
              <script>
                const form = document.querySelector('form');
                const save = form.querySelector('button');
                const remove = form.querySelector('input[value="Remove"]');
                form.oninput = () => {
                  setTimeout(() => { save.disabled = !form.elements.cname.value; }, 50);
                };
                form.onsubmit = (event) => {
                  event.preventDefault();
                  if (event.submitter !== save) throw new Error('Unexpected GitHub submitter');
                  const field = form.elements.cname;
                  const indicator = document.querySelector('[data-testid="extension.automation.indicator"]');
                  document.body.dataset.automationVisible = String(Boolean(indicator && indicator.getBoundingClientRect().width));
                  field.defaultValue = field.value;
                  remove.disabled = false;
                  document.body.dataset.saves = String(Number(document.body.dataset.saves ?? 0) + 1);
                };
              </script>`
            : '<a href="/fixture-do-not-use/fixture">Fixture repository</a>';
      response.end(`<!doctype html><main>${contents}</main>`);
      return;
    }
    const contents =
      request.url === hostedSite.path
        ? hostedSite.settings
        : `<a href="${hostedSite.path}">Project domains</a>`;
    response.end(`<!doctype html><main>${contents}</main>`);
    return;
  }
  if (request.url === '/dashboard') {
    response.end(`<!doctype html><main>
      <a href="/account/settings">Account settings</a>
      <a href="${websiteProject}">Website</a>
      <script>
        document.querySelector('a[href="${websiteProject}"]').onclick = event => {
          event.preventDefault();
          history.pushState({}, '', '${websiteProject}');
          document.querySelector('main').innerHTML = '<h1>Website</h1><a href="${websiteProject}/settings">Settings</a>';
        };
      </script>
    </main>`);
    return;
  }
  if (request.url === '/account/settings') {
    response.end(
      '<!doctype html><main><h1>Account settings</h1><a href="/dashboard">Projects</a></main>',
    );
    return;
  }
  const path = request.url;
  if (
    path === websiteRoute ||
    path === legacyWebsiteRoute ||
    path === apexWebsiteRoute
  ) {
    if (request.method !== 'POST') {
      response.end(websiteFixture(path));
      return;
    }
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      const choice = new URLSearchParams(body);
      assert.equal(choice.get('hostname'), zoneName);
      const mode = choice.get('mode');
      websiteAttachments.set(path, {
        primary: mode === 'www' ? www : zoneName,
        ...(mode === 'www' && { redirectFrom: zoneName }),
        ...(mode === 'apex-redirect' && { redirectFrom: www }),
      });
      response.writeHead(303, { Location: path });
      response.end();
    });
    return;
  }
  if (request.method === 'POST') {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      writes++;
      attachedHostname = new URLSearchParams(body).get('hostname') ?? '';
      attached = true;
      response.writeHead(303, { Location: route });
      response.end();
    });
    return;
  }
  if (request.url !== route) {
    response.end(
      '<!doctype html><title>Different project</title><main>Different project</main>',
    );
    return;
  }
  if (!attached) {
    response.end(`<!doctype html><title>Domains</title><main>
      <h1>Domains</h1><button id="add">Add Existing</button>
      <section id="form" role="dialog" hidden><h2>Add Domains</h2>
        <form method="POST" action="${route}">
          <input name="hostname" role="searchbox" aria-label="Domain 1" placeholder="example.com">
          <select aria-label="Environments"><option selected>Production</option><option>Preview</option></select>
          <select disabled><option>307 Temporary Redirect</option></select>
          <button id="submit" disabled>Add 0 Domains</button>
        </form>
      </section>
      <script>
      document.querySelector('#add').onclick = () => {
        history.replaceState({}, '', '?show-add-domain-modal=true');
        document.querySelector('#form').hidden = false;
        document.querySelector('#add').hidden = true;
      };
      document.querySelector('[name="hostname"]').oninput = ({target}) => {
        const submit = document.querySelector('#submit');
        submit.disabled = !target.value;
        submit.textContent = target.value ? 'Add Domain' : 'Add 0 Domains';
      };
      </script>
    </main>`);
    return;
  }
  if (request.headers['x-test-refresh']) refreshes++;
  response.end(`<!doctype html><title>Domains</title><main><article>
    <a href="https://${hostname}/">${hostname}</a>
    ${ready ? `<span>${certificateReady ? 'Valid Configuration' : 'Generating SSL Certificate'}</span>` : `<button id="status" aria-label="Invalid Configuration for ${hostname}" aria-expanded="false">1 issue Invalid Configuration</button>`}
    <span>Production</span><button id="refresh" aria-label="Refresh status for ${hostname}"></button>
    <table id="records" hidden><tr><th>Type</th><th>Name</th><th>Value</th></tr>
      <tr><td>CNAME</td><td>try</td><td>${target}</td></tr>
    </table>
    <script>
    const status = document.querySelector('#status');
    if (status) status.onclick = () => {
      status.setAttribute('aria-expanded', 'true');
      document.querySelector('#records').hidden = false;
    };
    document.querySelector('#refresh').onclick = () =>
      fetch(location.href, {headers:{'x-test-refresh':'1'}}).then(() => location.reload());
    </script>
  </article></main>`);
});

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function clickToolbar(context: BrowserContext, source: Page) {
  await source.bringToFront();
  // CDP selects the tab. Xvfb also needs the browser window to own keyboard focus.
  await exec('xdotool', [
    'search',
    '--onlyvisible',
    '--limit',
    '1',
    '--class',
    'chrom(ium|e)',
    'windowfocus',
    '--sync',
    '%1',
  ]);
  const opening = context
    .waitForEvent('page', { timeout: 8000 })
    .catch((cause) => {
      throw new Error(
        `The toolbar action did not open a tab from ${source.url()}.`,
        { cause },
      );
    });
  await exec('xdotool', ['key', '--clearmodifiers', 'alt+shift+y']);
  return opening;
}

async function openReview(context: BrowserContext, source: Page, url: string) {
  const review = await clickToolbar(context, source);
  await review.waitForURL(`${url}#*`);
  return review;
}

async function send<Reply = VercelBridgeReply>(
  page: Page,
  command:
    | VercelBridgeCommand
    | ResendBridgeCommand
    | RenderBridgeCommand
    | BrowserConnectionReviewHandoffCommand,
) {
  return page.evaluate(async (data) => {
    const params = new URLSearchParams(location.hash.slice(1));
    const chrome = (
      window as typeof window & {
        chrome: {
          runtime: {
            sendMessage(id: string, message: object): Promise<Reply>;
          };
        };
      }
    ).chrome;
    return chrome.runtime.sendMessage(params.get('extension') ?? '', {
      ...data,
      version: 1,
      attemptId: params.get('attempt'),
      providerTabId: Number(params.get('providerTab')),
    });
  }, command);
}

async function sendFromLauncher<Reply>(
  page: Page,
  extension: string,
  command:
    | BrowserConnectionStartCommand
    | BrowserConnectionLaunchCommand
    | typeof browserConnectionCapabilitiesCommand,
) {
  return page.evaluate(
    ({ extension, command }) => {
      const chrome = (
        window as typeof window & {
          chrome: {
            runtime: {
              sendMessage(id: string, message: object): Promise<Reply>;
            };
          };
        }
      ).chrome;
      return chrome.runtime.sendMessage(extension, command);
    },
    { extension, command },
  );
}

async function waitForAutomaticReview(
  page: Page,
  extension: string,
  launchId: string,
) {
  const command: BrowserConnectionLaunchCommand = {
    action: 'launch-status',
    version: 1,
    launchId,
  };
  let reviewPath: string | undefined;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const reply = await sendFromLauncher<BrowserConnectionLaunchReply>(
      page,
      extension,
      command,
    );
    if (!reply.ok) assert.fail(reply.reason);
    reviewPath = reply.reviewPath;
    if (reviewPath) break;
    await delay(150);
  }
  assert(reviewPath, 'The launch did not open DNS review automatically.');
  const review = new URL(reviewPath, page.url());
  assert.equal(review.origin, new URL(page.url()).origin);
  await page.evaluate(
    (href) => history.replaceState(null, '', href),
    review.href,
  );
}

async function foregroundTab(worker: Worker, review: Page) {
  const launch = parseBrowserConnectionReviewFragment(
    new URL(review.url()).hash,
  );
  assert(launch);
  return worker.evaluate(async (id) => {
    const { tabs } = (globalThis as WorkerGlobals).chrome;
    const provider = await tabs.get(id);
    if (provider.openerTabId === undefined)
      throw Error('Missing launch opener');
    const opener = await tabs.get(provider.openerTabId);
    if (provider.active) return 'provider';
    return opener.active ? 'review' : 'other';
  }, launch.providerTabId);
}

async function openGuidedLaunch(
  context: BrowserContext,
  opener: Page,
  extension: string,
  command: BrowserConnectionStartCommand,
  providerDashboard: string,
  access:
    | 'site-permission'
    | 'consent-only'
    | 'already-granted' = 'site-permission',
) {
  const [partner, launched] = await Promise.all([
    context.waitForEvent('page', { timeout: 15_000 }).catch((cause) => {
      throw new Error(`The ${command.provider} launch did not open a tab.`, {
        cause,
      });
    }),
    sendFromLauncher<BrowserConnectionStartReply>(
      opener,
      extension,
      command,
    ).then((reply) => {
      assert(
        reply?.ok,
        `Could not launch ${command.provider}: ${JSON.stringify(reply)}`,
      );
      return reply;
    }),
  ]);
  if (access === 'already-granted') {
    await partner.waitForURL(providerDashboard);
    return { partner, launchId: launched.launchId };
  }
  await partner.waitForURL(
    (url) => url.hostname === extension && url.pathname === '/connect.html',
  );
  assert.deepEqual(
    await sendFromLauncher<BrowserConnectionLaunchReply>(opener, extension, {
      action: 'launch-status',
      version: 1,
      launchId: launched.launchId,
    }),
    { ok: true },
  );
  await partner.bringToFront();
  await partner.getByRole('button').click();
  if (access === 'site-permission') {
    // Chrome briefly disables Allow and its native dialog has no Playwright locator.
    await delay(1400);
    await exec('xdotool', ['key', '--clearmodifiers', 'Tab', 'Return']);
  }
  await partner.waitForURL(providerDashboard);
  return { partner, launchId: launched.launchId };
}

async function checkDomainConnectApproval(
  context: BrowserContext,
  worker: Worker,
  consentUrl: string,
) {
  const service = 'https://service.example';
  await context.route(`${service}/**`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<h1>Service dashboard</h1>',
    }),
  );

  const scenarios = [
    {
      origin: 'https://dns-provider.example',
      prefix: '/dc',
      host: 'www',
      approves: true,
    },
    {
      origin: 'https://other-dns.example',
      prefix: '',
      host: '',
      approves: false,
    },
  ];
  for (const { origin, prefix, host, approves } of scenarios) {
    const callback = `${service}/callback`;
    const path = `${prefix}/v2/domainTemplates/providers/service.example/services/web/apply`;
    const link = `${origin}${path}?domain=example.com${host ? `&host=${host}` : ''}&redirect_uri=${encodeURIComponent(callback)}&state=hello%2f+ok&key=_key&sig=a%2Bb%3D`;
    const address = host ? `${host}.example.com` : 'example.com';
    const state = new URL(link).searchParams.get('state') ?? '';
    let consentVisits = 0;
    let dnsChanges = 0;
    await context.route(`${origin}/**`, async (route) => {
      const request = route.request();
      if (request.method() === 'GET') {
        assert.equal(request.url(), link);
        consentVisits++;
        await route.fulfill({
          contentType: 'text/html',
          body: `<h1>Review DNS changes</h1><p>${address}</p>
            <form action="/decision" method="post">
              <button name="change" value="approve">Approve DNS changes</button>
              <button name="change" value="decline">Decline</button>
            </form>`,
        });
        return;
      }
      assert.equal(request.method(), 'POST');
      assert.equal(request.url(), `${origin}/decision`);
      const change = new URLSearchParams(request.postData() ?? '').get(
        'change',
      );
      assert.equal(change, approves ? 'approve' : 'decline');
      const result = new URL(callback);
      result.searchParams.set('state', state);
      if (change === 'approve') dnsChanges++;
      else {
        result.searchParams.set('error', 'access_denied');
        result.searchParams.set('error_description', 'user_cancel');
      }
      await route.fulfill({ status: 303, headers: { location: result.href } });
    });

    const providerReview = await context.newPage();
    await providerReview.goto(`${service}/start`);
    await providerReview.evaluate(
      (state) => sessionStorage.setItem('connectionState', state),
      state,
    );
    const reviewId = crypto.randomUUID();
    const key = domainConnectReviewKey(reviewId);
    assert(key);
    await worker.evaluate(
      async ({ key, link }) => {
        const { storage } = (globalThis as WorkerGlobals).chrome;
        await storage.session.set({
          [key]: { link, expiresAt: Date.now() + 30_000 },
        });
      },
      { key, link },
    );
    await providerReview.goto(`${consentUrl}#${reviewId}`);
    const continueButton = providerReview.getByRole('button', {
      name: 'Continue to DNS provider',
    });
    await continueButton.waitFor();
    assert.equal(
      await providerReview.getByRole('status').innerText(),
      `Continue to ${origin} to review DNS changes ${host ? `for ${address} in example.com` : `in the ${address} zone`}.`,
    );
    assert.equal(consentVisits, 0);
    assert.equal(
      await worker.evaluate(async (key) => {
        return (
          await (globalThis as WorkerGlobals).chrome.storage.session.get(key)
        )[key];
      }, key),
      undefined,
    );

    await continueButton.click();
    await providerReview
      .getByRole('heading', { name: 'Review DNS changes' })
      .waitFor();
    assert.equal(consentVisits, 1);
    assert.equal(dnsChanges, 0);
    await providerReview
      .getByRole('button', {
        name: approves ? 'Approve DNS changes' : 'Decline',
      })
      .click();
    await providerReview.waitForURL(`${callback}?*`);
    const result = new URL(providerReview.url());
    assert.equal(result.searchParams.get('state'), state);
    assert.equal(
      result.searchParams.get('error'),
      approves ? null : 'access_denied',
    );
    assert.equal(
      result.searchParams.get('error_description'),
      approves ? null : 'user_cancel',
    );
    assert.equal(
      await providerReview.evaluate(() =>
        sessionStorage.getItem('connectionState'),
      ),
      state,
    );
    assert.equal(dnsChanges, approves ? 1 : 0);
    await providerReview.close();
  }

  const provider = 'https://closing-dns.example';
  const link = `${provider}/v2/domainTemplates/providers/service.example/services/web/apply?domain=example.com`;
  await context.route(link, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<button onclick="window.close()">Finish DNS approval</button>',
    }),
  );
  const source = await context.newPage();
  await source.goto(service);
  await source.evaluate((href) => {
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.textContent = 'Connect domain';
    document.body.append(anchor);
  }, link);
  await source.bringToFront();
  const reviewOpened = context.waitForEvent('page', { timeout: 5000 });
  await source
    .getByRole('link', { name: 'Connect domain' })
    .click({ button: 'right' });
  // The only installed extension's action is directly above Inspect.
  await exec('xdotool', ['key', '--clearmodifiers', 'End', 'Up', 'Return']);
  const review = await reviewOpened;
  await review.waitForURL(`${consentUrl}#*`);
  await review
    .getByRole('button', { name: 'Continue to DNS provider' })
    .click();
  const closed = review.waitForEvent('close', { timeout: 5000 });
  await review
    .getByRole('button', { name: 'Finish DNS approval' })
    .click()
    .catch((error: unknown) => {
      if (!review.isClosed()) throw error;
    });
  await closed;
  assert.equal(source.url(), `${service}/`);
  await source.getByRole('link', { name: 'Connect domain' }).waitFor();
  await source.close();
}

function launchFixtureExtension(bundle: string, profileName: string) {
  return chromium.launchPersistentContext(resolve(scratch, profileName), {
    executablePath: process.env.CHROME_FOR_TESTING,
    channel: process.env.CHROME_FOR_TESTING ? undefined : 'chromium',
    headless: false,
    args: [
      `--disable-extensions-except=${bundle}`,
      `--load-extension=${bundle}`,
    ],
  });
}

async function checkStandardBuild() {
  const bundle = resolve(scratch, 'standard-extension');
  await exec(process.execPath, [resolve(import.meta.dir, 'build.ts'), bundle], {
    env: {
      ...process.env,
      DOMAIN_CONNECTOR_PROFILE: resolve(
        import.meta.dir,
        'profiles/standard.json',
      ),
    },
  });
  const manifest = await Bun.file(resolve(bundle, 'manifest.json')).json();
  assert.deepEqual(manifest.permissions, ['storage', 'contextMenus']);
  for (const field of [
    'host_permissions',
    'optional_host_permissions',
    'externally_connectable',
    'key',
    'homepage_url',
    'action',
  ]) {
    assert(!Object.hasOwn(manifest, field), field);
  }
  const context = await launchFixtureExtension(bundle, 'standard-chrome');
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    assert.match(
      worker.url(),
      /^chrome-extension:\/\/[a-p]+\/domain-connect-menu\.js$/,
    );
    const consentUrl = `chrome-extension://${new URL(worker.url()).hostname}/connect.html`;
    await checkDomainConnectApproval(context, worker, consentUrl);
    console.log(
      'PASS: standalone Domain Connect approval, rejection, callback, and tab closure.',
    );
  } finally {
    await context.close();
  }
}

async function checkDefaultGuidedBuild() {
  const bundle = resolve(scratch, 'default-extension');
  await exec(process.execPath, [resolve(import.meta.dir, 'build.ts'), bundle], {
    env: { ...process.env, DOMAIN_CONNECTOR_PROFILE: undefined },
  });
  const context = await launchFixtureExtension(bundle, 'default-chrome');
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const extension = new URL(worker.url()).hostname;
    const page = context.pages()[0] ?? (await context.newPage());
    const { origin } = defaults.profile;
    await context.route(`${origin}/**`, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<title>DNS fixture</title>',
      }),
    );
    await page.goto(origin + browserConnectionStartPath);
    const capabilities = await sendFromLauncher<BrowserConnectionCapabilities>(
      page,
      extension,
      browserConnectionCapabilitiesCommand,
    );
    assert(capabilities.providers.includes('vercel'));
    await context.route('https://unrelated.example/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<title>Other DNS fixture</title>',
      }),
    );
    await page.goto('https://unrelated.example' + browserConnectionStartPath);
    await assert.rejects(
      sendFromLauncher(page, extension, browserConnectionCapabilitiesCommand),
    );
    console.log('PASS: default guided build accepts the Namefi launcher.');
  } finally {
    await context.close();
  }
}

async function checkCustomBridge(port: number, resend: string) {
  const origin = `http://dns-fixture.localhost:${port}`;
  const reviewBasePath = '/settings/dns/setup';
  const homePath = '/settings/dns';
  const profilePath = resolve(scratch, 'custom-profile.json');
  const bundle = resolve(scratch, 'custom-extension');
  await writeFile(
    profilePath,
    JSON.stringify({
      origin,
      reviewBasePath,
      homePath,
      apps: ['resend'],
      name: 'Fixture DNS Connector',
      shortName: 'Fixture DNS',
      description: 'Exercise a custom guided bridge.',
      actionTitle: 'Connect an app',
    }),
  );
  await exec(process.execPath, [resolve(import.meta.dir, 'build.ts'), bundle], {
    env: {
      ...process.env,
      DOMAIN_CONNECTOR_PROFILE: profilePath,
      DOMAIN_CONNECTOR_TEST_RESEND_ORIGIN: resend,
    },
  });
  const manifest = await Bun.file(resolve(bundle, 'manifest.json')).json();
  assert.deepEqual(manifest.optional_host_permissions, [
    'http://resend.localhost/*',
  ]);
  const context = await launchFixtureExtension(bundle, 'custom-chrome');
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const extension = new URL(worker.url()).hostname;
    const source = context.pages()[0] ?? (await context.newPage());
    await source.goto(`${origin}/domains/connect/start`);
    const oldRouteReply = await sendFromLauncher<BrowserConnectionCapabilities>(
      source,
      extension,
      browserConnectionCapabilitiesCommand,
    ).catch(() => undefined);
    assert.equal(oldRouteReply, undefined);
    const review = await clickToolbar(context, source);
    await review.waitForURL(origin + homePath);
    await review.goto(origin + browserConnectionLauncherPath(reviewBasePath));
    const capabilities = await sendFromLauncher<BrowserConnectionCapabilities>(
      review,
      extension,
      browserConnectionCapabilitiesCommand,
    );
    assert.deepEqual(capabilities, {
      ok: true,
      providers: ['resend'],
      hostnameProviders: ['resend'],
      apexProviders: [],
    });
    const { partner, launchId } = await openGuidedLaunch(
      context,
      review,
      extension,
      { action: 'start', version: 1, provider: 'resend', zoneName },
      resend + '/domains',
    );
    await partner.getByRole('link', { name: hostname }).click();
    await waitForAutomaticReview(review, extension, launchId);
    const url = new URL(review.url());
    assert.equal(
      url.pathname,
      browserConnectionReviewPath('resend', reviewBasePath),
    );
    const attempt = parseBrowserConnectionReviewFragment(url.hash);
    assert.equal(attempt?.extension, extension);
    assert.equal(attempt?.attemptId, launchId);
    assert.deepEqual(
      [...new URLSearchParams(url.hash.slice(1)).keys()],
      ['extension', 'attempt', 'providerTab'],
    );
    assert((await send<ResendBridgeReply>(review, { action: 'inspect' })).ok);
    console.log('PASS: custom DNS provider origin, routes, and guided review.');
  } finally {
    await context.close();
  }
}

try {
  await checkStandardBuild();
  await checkDefaultGuidedBuild();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const dnsDashboard = `http://dns-dashboard.localhost:${address.port}`;
  const provider = `http://vercel.localhost:${address.port}`;
  const resend = `http://resend.localhost:${address.port}`;
  const render = `http://render.localhost:${address.port}`;
  const bundle = resolve(scratch, 'extension');
  const profilePath = resolve(scratch, 'fixture-profile.json');
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicKeyBytes = publicKey.export({ type: 'spki', format: 'der' });
  const profile = {
    origin: dnsDashboard,
    name: 'Domain Connector Browser Fixture',
    shortName: 'Fixture',
    description: 'Exercise guided setup against local fixtures.',
    actionTitle: 'Start fixture setup',
    publicKey: publicKeyBytes.toString('base64'),
  };
  await writeFile(profilePath, JSON.stringify(profile));
  await exec(process.execPath, [resolve(import.meta.dir, 'build.ts'), bundle], {
    env: {
      ...process.env,
      DOMAIN_CONNECTOR_PROFILE: profilePath,
      DOMAIN_CONNECTOR_TEST_VERCEL_ORIGIN: provider,
      DOMAIN_CONNECTOR_TEST_RESEND_ORIGIN: resend,
      DOMAIN_CONNECTOR_TEST_RENDER_ORIGIN: render,
      ...Object.fromEntries(
        hostedSites.map((site) => [
          `DOMAIN_CONNECTOR_TEST_${site.provider.toUpperCase()}_ORIGIN`,
          hostedOrigin(site, address.port),
        ]),
      ),
    },
  });
  const manifest = await Bun.file(resolve(bundle, 'manifest.json')).json();
  assert.equal(manifest.name, profile.name);
  assert.equal(manifest.short_name, profile.shortName);
  assert.equal(manifest.description, profile.description);
  assert.equal(manifest.action.default_title, profile.actionTitle);
  assert.equal(manifest.icons[48], 'icons/48.png');
  assert.deepEqual(manifest.action.default_icon, {
    16: 'icons/16.png',
    32: 'icons/32.png',
  });
  assert.equal(manifest.homepage_url, dnsDashboard);
  assert.equal(manifest.key, profile.publicKey);
  assert.deepEqual(manifest.externally_connectable.matches, [
    'http://dns-dashboard.localhost/*',
  ]);
  // Chrome maps the first 128 bits of the public key's SHA-256 to a–p.
  const fixtureId = createHash('sha256')
    .update(publicKeyBytes)
    .digest('hex')
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (digit) =>
      String.fromCharCode(97 + Number.parseInt(digit, 16)),
    );
  const context = await launchFixtureExtension(bundle, 'guided-chrome');
  try {
    const source = context.pages()[0] ?? (await context.newPage());
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    assert.match(worker.url(), /^chrome-extension:\/\/[a-p]+\/worker\.js$/);
    const extension = new URL(worker.url()).hostname;
    assert.equal(extension, fixtureId);
    const consentUrl = `chrome-extension://${extension}/connect.html`;
    const consentKey = 'browser-connection-dashboard-consent-v1';
    await source.goto(provider + route);

    // A disclosure belongs to the project active when the user clicked.
    const stale = await clickToolbar(context, source);
    await stale.waitForURL(consentUrl);
    const staleButton = stale.getByRole('button');
    await staleButton.waitFor();
    await source.evaluate(
      (path) => history.pushState(null, '', path),
      websiteRoute,
    );
    await staleButton.click();
    await staleButton.waitFor({ state: 'hidden' });
    assert.equal(stale.url(), consentUrl);
    await stale.close();
    await source.goto(provider + route);

    const review = await clickToolbar(context, source);
    await review.waitForURL(consentUrl);
    await review.waitForFunction(
      () =>
        document.querySelector<HTMLImageElement>('img[src="icons/48.png"]')
          ?.naturalWidth === 48,
    );
    const consent = review.getByRole('button');
    await consent.waitFor();
    const beforeConsent = await worker.evaluate(async (key) => {
      const { storage } = (globalThis as WorkerGlobals).chrome;
      return {
        consent: (await storage.local.get(key))[key],
        session: await storage.session.get(null),
      };
    }, consentKey);
    assert.equal(beforeConsent.consent, undefined);
    assert(!JSON.stringify(beforeConsent.session).includes('fixture-landing'));
    assert.equal(writes, 0);
    await consent.click();
    await review.waitForURL(`${dnsDashboard}/domains/connect/vercel#*`);
    const consented = await worker.evaluate(
      async ({ key, origin }) => {
        const { permissions, storage } = (globalThis as WorkerGlobals).chrome;
        return {
          consent: (await storage.local.get(key))[key],
          optionalHostAccess: await permissions.contains({ origins: [origin] }),
        };
      },
      { key: consentKey, origin: 'http://vercel.localhost/*' },
    );
    assert.deepEqual(consented, { consent: true, optionalHostAccess: false });
    const clearConsent = () =>
      worker.evaluate(
        (key) => (globalThis as WorkerGlobals).chrome.storage.local.remove(key),
        consentKey,
      );
    const initial = await send(review, { action: 'context' });
    assert.deepEqual(initial, {
      ok: true,
      project: { team: 'fixture-team', project: 'fixture-landing' },
      selection: null,
      websiteAddresses: true,
    });

    const copied = await context.newPage();
    await copied.goto(review.url());
    assert.deepEqual(
      await send(copied, { action: 'attach', hostname, zoneName }),
      {
        ok: false,
        reason: 'wrong-tab',
      },
    );
    await copied.close();
    assert.equal(writes, 0);

    const missing = await send(review, {
      action: 'recover',
      hostname,
      zoneName,
    });
    assert(missing.ok && missing.selection === null);
    assert.equal(writes, 0);

    await send(review, { action: 'attach', hostname, zoneName });
    let state = await send(review, { action: 'inspect' });
    for (
      let i = 0;
      i < 20 && (!state.ok || state.dashboard?.kind !== 'attached');
      i++
    ) {
      await delay(150);
      state = await send(review, { action: 'inspect' });
    }
    assert(
      state.ok && state.dashboard?.kind === 'attached',
      JSON.stringify(state),
    );
    assert.deepEqual(state.dashboard.records, [
      { type: 'CNAME', name: 'try', value: target.slice(0, -1) },
    ]);
    assert.equal(writes, 1);
    assert.equal(attachedHostname, hostname);
    await send(review, { action: 'resume', hostname, zoneName });
    assert.equal(writes, 1);

    ready = true;
    const refreshed = source.waitForEvent('load');
    await send(review, { action: 'refresh' });
    await refreshed;
    assert.equal(refreshes, 1);
    const verified = await send(review, { action: 'inspect' });
    assert(verified.ok && verified.dashboard?.kind === 'valid');
    certificateReady = true;
    await source.reload();
    await send(review, { action: 'finish' });
    const completed = await send(review, { action: 'context' });
    assert(completed.ok);
    assert.deepEqual(completed.selection, { hostname, zoneName });
    const recoveredPage = await openReview(
      context,
      source,
      `${dnsDashboard}/domains/connect/vercel`,
    );
    const fresh = await send(recoveredPage, { action: 'context' });
    assert(fresh.ok && fresh.selection === null);
    const recovered = await send(recoveredPage, {
      action: 'recover',
      hostname,
      zoneName,
    });
    assert(recovered.ok && recovered.dashboard?.kind === 'valid');
    assert.deepEqual(recovered.selection, { hostname, zoneName });
    await source.goto(provider + '/fixture-team/other/settings/domains');
    const otherProject = await send(recoveredPage, { action: 'inspect' });
    assert(otherProject.ok && otherProject.dashboard?.kind === 'unsupported');
    assert.equal(writes, 1);
    await source.goto(resend + resendRoute);
    const resendReview = await openReview(
      context,
      source,
      `${dnsDashboard}/domains/connect/resend`,
    );
    const resendRecords = await send<ResendBridgeReply>(resendReview, {
      action: 'inspect',
    });
    assert(
      resendRecords.ok &&
        resendRecords.domainId === resendId &&
        resendRecords.dashboard?.kind === 'records',
    );
    assert.equal(resendRecords.dashboard.hostname, hostname);
    assert.equal(resendRecords.dashboard.records.length, 3);
    assert.equal(
      resendRecords.dashboard.records[0]?.value,
      `p=${'AbC'.repeat(55)}`,
    );
    const keyCell = source.locator('#dkim [role="button"]');
    await keyCell.evaluate((node) =>
      node.setAttribute('aria-label', 'Copy p=changed-key'),
    );
    await send<ResendBridgeReply>(resendReview, { action: 'inspect' });
    await send<ResendBridgeReply>(resendReview, {
      action: 'refresh',
      expected: resendRecords.dashboard,
    });
    assert(await source.locator('#verify').isEnabled());
    await keyCell.evaluate((node) => node.removeAttribute('aria-label'));
    const clipped = await send<ResendBridgeReply>(resendReview, {
      action: 'refresh',
      expected: resendRecords.dashboard,
    });
    assert(clipped.ok && clipped.dashboard?.kind === 'unavailable');
    assert(await source.locator('#verify').isEnabled());
    await source
      .locator('#dkim [role="button"]')
      .evaluate(
        (node, key) => node.setAttribute('aria-label', key),
        `Copy p=${'AbC'.repeat(55)}`,
      );
    const refresh = await send<ResendBridgeReply>(resendReview, {
      action: 'refresh',
      expected: resendRecords.dashboard,
    });
    assert(
      refresh.ok &&
        refresh.dashboard?.kind === 'records' &&
        refresh.dashboard.verificationRequested,
    );
    assert(
      await source.locator('#verify').isDisabled(),
      JSON.stringify(refresh),
    );
    const resendVerified = await send<ResendBridgeReply>(resendReview, {
      action: 'inspect',
    });
    assert(resendVerified.ok && resendVerified.dashboard?.kind === 'verified');
    await source.goto(resend + '/domains/f0000000-0000-4000-8000-000000000000');
    const otherDomain = await send<ResendBridgeReply>(resendReview, {
      action: 'inspect',
    });
    assert(otherDomain.ok && otherDomain.dashboard?.kind === 'unavailable');

    await clearConsent();
    assert.deepEqual(
      await send<ResendBridgeReply>(resendReview, { action: 'inspect' }),
      { ok: false, reason: 'interrupted' },
    );
    const launchUrl = `${dnsDashboard}/domains/connect/start`;
    const websiteReview = await context.newPage();
    await websiteReview.goto(`${dnsDashboard}/domains/${zoneName}`);
    await websiteReview.evaluate(
      (href) => history.pushState(null, '', href),
      launchUrl,
    );
    const websiteAddress = { zoneName, hostname: www, redirectFrom: zoneName };
    const { partner: website, launchId } = await openGuidedLaunch(
      context,
      websiteReview,
      extension,
      {
        action: 'start',
        version: 1,
        provider: 'vercel',
        zoneName,
        deferReviewFocus: true,
        website: { hostname: www, redirectFrom: zoneName },
      },
      `${provider}/dashboard`,
    );
    await website.getByRole('link', { name: 'Account settings' }).click();
    await website.waitForURL(`${provider}/account/settings`);
    assert.deepEqual(
      await sendFromLauncher<BrowserConnectionLaunchReply>(
        websiteReview,
        extension,
        {
          action: 'launch-status',
          version: 1,
          launchId,
        },
      ),
      { ok: true },
    );
    await website.getByRole('link', { name: 'Projects' }).click();
    const tabsBeforeReview = context.pages().length;
    await website.getByRole('link', { name: 'Website' }).click();
    await website.waitForURL(`${provider}${websiteRoute}`);
    await waitForAutomaticReview(websiteReview, extension, launchId);
    await websiteReview.waitForURL(`${dnsDashboard}/domains/connect/vercel#*`);
    const guided = await send(websiteReview, { action: 'context' });
    assert(guided.ok && guided.website);
    assert.equal(guided.zoneName, zoneName);
    assert.deepEqual(guided.website, websiteAddress);
    assert.equal(guided.deferReviewFocus, true);
    const indicator = website.getByTestId('extension.automation.indicator');
    await indicator.waitFor();
    assert.equal(await foregroundTab(worker, websiteReview), 'provider');
    assert.equal(context.pages().length, tabsBeforeReview);
    assert.deepEqual(
      await send(websiteReview, {
        action: 'attach',
        zoneName: 'different.example',
        hostname: 'www.different.example',
        redirectFrom: 'different.example',
      }),
      { ok: false, reason: 'wrong-tab' },
    );
    await send(websiteReview, {
      action: 'attach',
      ...guided.website,
    });
    await website.locator('article').first().waitFor();
    const pair = await send(websiteReview, { action: 'inspect' });
    assert(
      pair.ok && pair.dashboard?.kind === 'attached',
      JSON.stringify(pair),
    );
    assert.deepEqual(pair.dashboard.records, [
      { type: 'CNAME', name: 'www', value: target.slice(0, -1) },
      { type: 'A', name: '@', value: apexAddress },
    ]);
    assert.deepEqual(websiteAttachments.get(websiteRoute), {
      primary: www,
      redirectFrom: zoneName,
    });
    await website.locator('article').evaluateAll((cards) => {
      for (const [index, card] of cards.entries()) {
        const owner = card.querySelector('h3')?.textContent;
        const button = card.querySelector('button[aria-label]');
        const status =
          index === 0 ? 'Valid Configuration' : 'Generating SSL Certificate';
        button?.setAttribute('aria-label', `${status} for ${owner}`);
        if (button) button.textContent = status;
        card.querySelector('table')?.remove();
      }
    });
    const needsCertificate = await send(websiteReview, { action: 'inspect' });
    assert(
      needsCertificate.ok &&
        needsCertificate.dashboard?.kind === 'valid' &&
        needsCertificate.dashboard.httpsReady === false,
      JSON.stringify(needsCertificate),
    );
    assert.deepEqual(
      needsCertificate.dashboard.records,
      pair.dashboard.records,
    );
    await website
      .getByRole('button', {
        name: `Generating SSL Certificate for ${zoneName}`,
      })
      .evaluate((button, zone) => {
        button.setAttribute('aria-label', `Valid Configuration for ${zone}`);
        button.textContent = 'Valid Configuration';
      }, zoneName);
    const pairReady = await send(websiteReview, { action: 'inspect' });
    assert(
      pairReady.ok &&
        pairReady.dashboard?.kind === 'valid' &&
        pairReady.dashboard.httpsReady === true,
      JSON.stringify(pairReady),
    );

    const handoff = (
      outcome: BrowserConnectionReviewHandoffCommand['outcome'],
    ) =>
      send<{ ok: boolean }>(websiteReview, {
        action: 'review-handoff',
        outcome,
      });
    assert.deepEqual(await handoff('provider-input'), { ok: true });
    assert.equal(await foregroundTab(worker, websiteReview), 'provider');
    await website.reload();
    await indicator.waitFor();

    const other = await context.newPage();
    await other.bringToFront();
    assert.deepEqual(await handoff('ready'), { ok: true });
    assert.equal(await foregroundTab(worker, websiteReview), 'other');
    await website.bringToFront();
    // The accessible button lives in a closed shadow root.
    const inspector = await context.newCDPSession(website);
    const { nodes } = await inspector.send('Accessibility.getFullAXTree');
    const action = nodes.find(
      (node) =>
        node.role?.value === 'button' && node.name?.value === 'Review DNS',
    );
    assert(action?.backendDOMNodeId);
    const { model } = await inspector.send('DOM.getBoxModel', {
      backendNodeId: action.backendDOMNodeId,
    });
    await website.mouse.click(
      (model.content[0] + model.content[4]) / 2,
      (model.content[1] + model.content[5]) / 2,
    );
    await inspector.detach();
    await websiteReview.waitForFunction(() => document.hasFocus());
    assert.equal(await foregroundTab(worker, websiteReview), 'review');
    await other.close();

    for (const deferReviewFocus of [true, undefined] as const) {
      const nextReview = await context.newPage();
      await nextReview.goto(launchUrl);
      const next = await openGuidedLaunch(
        context,
        nextReview,
        extension,
        {
          action: 'start',
          version: 1,
          provider: 'vercel',
          zoneName,
          website: { hostname: www },
          deferReviewFocus,
        },
        `${provider}/dashboard`,
        'already-granted',
      );
      await next.partner.getByRole('link', { name: 'Website' }).click();
      await next.partner.waitForURL(provider + websiteRoute);
      await waitForAutomaticReview(nextReview, extension, next.launchId);
      if (deferReviewFocus) {
        assert.equal(await foregroundTab(worker, nextReview), 'provider');
        assert.deepEqual(
          await send(nextReview, {
            action: 'review-handoff',
            outcome: 'ready',
          }),
          { ok: true },
        );
      } else {
        const legacy = await send(nextReview, { action: 'context' });
        assert(legacy.ok);
        assert.equal(legacy.deferReviewFocus, undefined);
        await nextReview.waitForFunction(() => document.hasFocus());
      }
      assert.equal(await foregroundTab(worker, nextReview), 'review');
      await next.partner.close();
      await nextReview.close();
    }

    await website.goto(provider + legacyWebsiteRoute);
    const legacyReview = await openReview(
      context,
      website,
      `${dnsDashboard}/domains/connect/vercel`,
    );
    await send(legacyReview, {
      action: 'attach',
      zoneName,
      hostname: zoneName,
      redirectFrom: www,
    });
    await website.locator('article').first().waitFor();
    const reverse = await send(legacyReview, { action: 'inspect' });
    assert(
      reverse.ok && reverse.dashboard?.kind === 'attached',
      JSON.stringify(reverse),
    );
    assert.deepEqual(websiteAttachments.get(legacyWebsiteRoute), {
      primary: zoneName,
      redirectFrom: www,
    });

    await website.goto(provider + apexWebsiteRoute);
    const apexReview = await openReview(
      context,
      website,
      `${dnsDashboard}/domains/connect/vercel`,
    );
    await send(apexReview, { action: 'attach', zoneName, hostname: zoneName });
    await website.locator('article').first().waitFor();
    const apex = await send(apexReview, { action: 'inspect' });
    assert(
      apex.ok && apex.dashboard?.kind === 'attached',
      JSON.stringify(apex),
    );
    assert.deepEqual(apex.dashboard.records, [
      { type: 'A', name: '@', value: apexAddress },
    ]);
    assert.deepEqual(websiteAttachments.get(apexWebsiteRoute), {
      primary: zoneName,
    });

    const sendingReview = await context.newPage();
    await sendingReview.goto(launchUrl);
    const { partner: sending, launchId: sendingId } = await openGuidedLaunch(
      context,
      sendingReview,
      extension,
      { action: 'start', version: 1, provider: 'resend', zoneName, hostname },
      `${resend}/domains`,
    );
    await waitForAutomaticReview(sendingReview, extension, sendingId);
    await sendingReview.waitForURL(`${dnsDashboard}/domains/connect/resend#*`);
    const openingRecords = await send<ResendBridgeReply>(sendingReview, {
      action: 'inspect',
    });
    assert(openingRecords.ok && openingRecords.dashboard?.kind === 'records');
    await sending.waitForURL(resend + resendRoute);
    const sendingRecords = await send<ResendBridgeReply>(sendingReview, {
      action: 'inspect',
    });
    assert(sendingRecords.ok && sendingRecords.dashboard?.kind === 'records');
    assert.equal(sendingRecords.zoneName, zoneName);
    assert.equal(sendingRecords.domainId, resendId);
    assert.deepEqual(sendingRecords.dashboard, resendRecords.dashboard);
    await send<ResendBridgeReply>(sendingReview, {
      action: 'refresh',
      expected: sendingRecords.dashboard,
    });
    const sendingVerified = await send<ResendBridgeReply>(sendingReview, {
      action: 'inspect',
    });
    assert(
      sendingVerified.ok && sendingVerified.dashboard?.kind === 'verified',
    );

    const renderReview = await context.newPage();
    await renderReview.goto(launchUrl);
    const capabilities = await sendFromLauncher<BrowserConnectionCapabilities>(
      renderReview,
      extension,
      browserConnectionCapabilitiesCommand,
    );
    assert(capabilities.ok);
    assert.deepEqual(
      new Set(capabilities.providers),
      new Set([
        'vercel',
        'resend',
        'render',
        ...hostedSites.map(({ provider }) => provider),
      ]),
    );
    assert(capabilities.hostnameProviders?.includes('render'));
    assert(capabilities.apexProviders?.includes('netlify'));
    const { partner: renderService, launchId: renderLaunchId } =
      await openGuidedLaunch(
        context,
        renderReview,
        extension,
        { action: 'start', version: 1, provider: 'render', zoneName, hostname },
        render + '/',
      );
    await renderService.getByRole('link', { name: 'Website' }).click();
    await renderService.waitForURL(`${render}${renderRoute}#custom-domains`);
    const renderForm = renderService.getByRole('dialog');
    const renderField = renderForm.getByRole('textbox');
    let renderPrepared = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      const progress = await sendFromLauncher<BrowserConnectionLaunchReply>(
        renderReview,
        extension,
        { action: 'launch-status', version: 1, launchId: renderLaunchId },
      );
      assert(progress.ok && !progress.reviewPath);
      if (progress.needsProviderInput) {
        renderPrepared = true;
        break;
      }
      await delay(150);
    }
    assert(renderPrepared);
    assert.equal(await renderField.inputValue(), hostname);
    await renderForm.getByRole('button', { name: 'Add Custom Domain' }).click();
    await waitForAutomaticReview(renderReview, extension, renderLaunchId);
    await renderReview.waitForURL(`${dnsDashboard}/domains/connect/render#*`);
    assert.deepEqual(
      await send<RenderBridgeReply>(renderReview, { action: 'inspect' }),
      {
        ok: true,
        serviceId: renderId,
        zoneName,
        hostname,
        canVerify: true,
        dashboard: {
          target: renderTarget,
          domains: [{ hostname, verified: false }],
        },
      },
    );
    const renderVerification = await send<RenderBridgeReply>(renderReview, {
      action: 'refresh',
      expected: { hostname, target: renderTarget },
    });
    assert(
      renderVerification.ok &&
        renderVerification.dashboard?.verificationRequested,
    );
    const renderVerified = await send<RenderBridgeReply>(renderReview, {
      action: 'inspect',
    });
    assert(renderVerified.ok && renderVerified.dashboard?.domains[0]?.verified);
    await renderService.goto(render + otherRenderRoute);
    assert.deepEqual(
      await send<RenderBridgeReply>(renderReview, { action: 'inspect' }),
      {
        ok: false,
        reason: 'wrong-tab',
      },
    );

    await renderService.goto(`${render}${renderRoute}?compact#custom-domains`);
    const renderToolbarReview = await openReview(
      context,
      renderService,
      `${dnsDashboard}/domains/connect/render`,
    );
    assert.deepEqual(
      await send<RenderBridgeReply>(renderToolbarReview, { action: 'inspect' }),
      {
        ok: true,
        serviceId: renderId,
        canVerify: true,
        dashboard: {
          target: renderTarget,
          domains: [{ hostname, verified: true }],
        },
      },
    );

    for (const site of hostedSites) {
      const { provider, siteId, verified, verification } = site;
      gitLabHostnameSetup = provider === 'gitlab-pages';
      const withHostname = gitLabHostnameSetup || provider === 'netlify';
      const { dashboardPath } = browserConnectionProviders[provider];
      const reviewPath = browserConnectionReviewPath(provider);
      const origin = hostedOrigin(site, address.port);
      const guidedReview = await context.newPage();
      await guidedReview.goto(launchUrl);
      const { partner, launchId } = await openGuidedLaunch(
        context,
        guidedReview,
        extension,
        {
          action: 'start',
          version: 1,
          provider,
          zoneName,
          ...(withHostname && { hostname }),
        },
        origin + dashboardPath,
      );
      await partner
        .getByRole('link', {
          name: gitLabHostnameSetup ? 'Fixture project' : 'Project domains',
        })
        .click();
      await waitForAutomaticReview(guidedReview, extension, launchId);
      await guidedReview.waitForURL(`${dnsDashboard}${reviewPath}#*`);

      const captured = {
        ok: true,
        siteId,
        dashboard: {
          target: site.target,
          domains: [
            { hostname, verified, ...(verification && { verification }) },
          ],
        },
      };
      assert.deepEqual(
        await send<HostedSiteBridgeReply>(guidedReview, { action: 'inspect' }),
        { ...captured, zoneName, ...(withHostname && { hostname }) },
        `${provider} guided capture`,
      );
      if (provider === 'netlify')
        assert.equal(
          await partner.locator('dialog').getAttribute('data-dismissed'),
          null,
          'Netlify DNS reread keeps the bound dialog open in the background',
        );
      if (gitLabHostnameSetup) assert.equal(gitLabSubmissions, 1);
      await partner.reload();
      const toolbarReview = await openReview(
        context,
        partner,
        dnsDashboard + reviewPath,
      );
      assert.deepEqual(
        await send<HostedSiteBridgeReply>(toolbarReview, { action: 'inspect' }),
        captured,
        `${provider} toolbar capture`,
      );
      await partner.goto(origin + dashboardPath);
      assert.deepEqual(
        await send<HostedSiteBridgeReply>(toolbarReview, { action: 'inspect' }),
        { ok: false, reason: 'wrong-tab' },
        `${provider} stale project`,
      );
      await toolbarReview.close();
      await guidedReview.close();
      await partner.close();
    }
    gitLabHostnameSetup = false;

    const netlify = hostedSites.find(({ provider }) => provider === 'netlify');
    assert(netlify);
    netlifyApexSetup = true;
    const netlifyReview = await context.newPage();
    await netlifyReview.goto(launchUrl);
    const netlifyLaunch = await openGuidedLaunch(
      context,
      netlifyReview,
      extension,
      {
        action: 'start',
        version: 1,
        provider: 'netlify',
        zoneName,
        hostname: zoneName,
      },
      hostedOrigin(netlify, address.port) +
        browserConnectionProviders.netlify.dashboardPath,
      'already-granted',
    );
    await netlifyLaunch.partner
      .getByRole('link', { name: 'Project domains' })
      .click();
    await waitForAutomaticReview(
      netlifyReview,
      extension,
      netlifyLaunch.launchId,
    );
    const apexDashboard = {
      target: netlify.target,
      domains: [{ hostname: zoneName, verified: false, netlifyApex: true }],
    };
    assert.deepEqual(
      await send<HostedSiteBridgeReply>(netlifyReview, { action: 'inspect' }),
      {
        ok: true,
        siteId: netlify.siteId,
        zoneName,
        hostname: zoneName,
        dashboard: apexDashboard,
      },
    );
    assert.equal(
      await netlifyLaunch.partner.locator('body').getAttribute('data-saves'),
      '1',
    );
    await netlifyReview.close();
    const netlifyToolbarReview = await openReview(
      context,
      netlifyLaunch.partner,
      dnsDashboard + browserConnectionReviewPath('netlify'),
    );
    assert.deepEqual(
      await send<HostedSiteBridgeReply>(netlifyToolbarReview, {
        action: 'inspect',
      }),
      {
        ok: true,
        siteId: netlify.siteId,
        dashboard: apexDashboard,
      },
    );
    await netlifyToolbarReview.close();
    await netlifyLaunch.partner.close();
    netlifyApexSetup = false;

    // Choose a repo only. The extension adds the selected address once and
    // opens review for that same address, without another click on GitHub.
    const github = hostedSites.find(
      ({ provider }) => provider === 'github-pages',
    );
    assert(github);
    const githubOrigin = hostedOrigin(github, address.port);
    githubHostnameSetup = true;
    const githubReview = await context.newPage();
    await githubReview.goto(launchUrl);
    const githubLaunch = await openGuidedLaunch(
      context,
      githubReview,
      extension,
      {
        action: 'start',
        version: 1,
        provider: 'github-pages',
        zoneName,
        hostname,
      },
      githubOrigin + browserConnectionProviders['github-pages'].dashboardPath,
      'already-granted',
    );
    await githubLaunch.partner
      .getByRole('link', { name: 'Fixture repository' })
      .click();
    await waitForAutomaticReview(
      githubReview,
      extension,
      githubLaunch.launchId,
    );
    const githubRecords = await send<HostedSiteBridgeReply>(githubReview, {
      action: 'inspect',
    });
    assert(githubRecords.ok && githubRecords.hostname === hostname);
    assert.deepEqual(githubRecords.dashboard?.domains, [
      { hostname, verified: false },
    ]);
    assert.equal(
      await githubLaunch.partner.locator('body').getAttribute('data-saves'),
      '1',
    );
    assert.equal(
      await githubLaunch.partner
        .locator('body')
        .getAttribute('data-automation-visible'),
      'true',
    );
    await githubLaunch.partner
      .getByTestId('extension.automation.indicator')
      .waitFor({ state: 'detached' });
    await githubReview.close();
    await githubLaunch.partner.close();

    await clearConsent();
    await sendingReview.goto(launchUrl);
    const { partner: cancelledPartner, launchId: cancelledId } =
      await openGuidedLaunch(
        context,
        sendingReview,
        extension,
        { action: 'start', version: 1, provider: 'resend', zoneName },
        `${resend}/domains`,
        'consent-only',
      );
    await sendingReview.evaluate(
      (zone) => history.pushState(null, '', `/domains/${zone}`),
      zoneName,
    );
    assert.deepEqual(
      await sendFromLauncher<BrowserConnectionLaunchReply>(
        sendingReview,
        extension,
        { action: 'cancel-launch', version: 1, launchId: cancelledId },
      ),
      { ok: true },
    );
    await cancelledPartner.getByRole('link', { name: hostname }).click();
    await sendingReview.goto(launchUrl);
    assert.deepEqual(
      await sendFromLauncher<BrowserConnectionLaunchReply>(
        sendingReview,
        extension,
        { action: 'launch-status', version: 1, launchId: cancelledId },
      ),
      { ok: false, reason: 'expired' },
    );

    await checkDomainConnectApproval(context, worker, consentUrl);

    console.log(
      `PASS: First-use consent and site access, both entry points for ${capabilities.providers.join(', ')}, website redirects, record capture, verification, automation disclosure, and standard Domain Connect approval, rejection, and callback.`,
    );
  } finally {
    await context.close();
  }
  await checkCustomBridge(address.port, resend);
} finally {
  server.close();
  await rm(scratch, { recursive: true, force: true });
}
