# 1C Web Integration
Run on an IT-approved Linux or other Node.js host with access to the private 1C network. No Windows desktop agent required.

1. Install Node.js 20+, then in this directory run npm install playwright and npx playwright install chromium (install OS dependencies as needed).
2. Set ONEC_WEB_TOKEN to a random secret of at least 32 characters. Set ONEC_BASES_JSON to a JSON object keyed by the exact address stored in the website directory. Each value contains url, inn, loginEnv, passwordEnv, dateSelector, tableSelector, readySelector, qtyTotalSelector, sumTotalSelector, and optional userSelector. Credentials are read from the named environment variables, never committed.
3. Set ONEC_UI_ORIGIN to the exact authorized website origin. Default is https://solishtiruv-20.vercel.app. Use an IT-approved HTTPS reverse proxy in front of the loopback service (default 127.0.0.1:8787). Do not expose it publicly without access controls. Use HTTPS for 1C too; ONEC_ALLOW_INTERNAL_HTTP=1 is only for explicitly authorized isolated internal networks.
4. Run node server.mjs. Enter the HTTPS service URL and token in Solishtiruv's 1C Web Integration panel. Start with Ulanishni tekshirish.
5. Configure real DOM selectors using browser inspection. Report table may be virtualized; if independent totals cannot verify the extracted rows, do not publish the snapshot. Authentication and extraction have not been tested on the actual 1C host.
6. The web UI stages all selected reports before replacing company balances; any failed base blocks that batch. Existing stock is browser-local, not a shared server database.

No passwords, internal credentials, or real company data should be placed in the public GitHub repository.
