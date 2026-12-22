# Solishtiruv 2.0 1C integration

## Stable Connector contract

The installed Chrome extension (Solishtiruv 2910, baseline 3.3.1) is a separately released, read-only connector. Ordinary site releases must continue working with this installed version, without extension reload or reinstallation.

- Keep the existing page-to-extension `stock2910:request` and `stock2910:response` message channels.
- Requests carry an independent string `id`, an `op` of `list` or `capture`, and a `base` only for capture. Responses echo the id and contain either `result` or `error`.
- `list` provides configured base entries (`base`, `duplicate`, `mode`); `capture` returns the existing V6 2910 JSON snapshot. Do not use a site build/version check to reject a compatible connector.
- Preserve compatibility with the established report validation, storage keys and saved automatic-refresh settings. Preserve existing data if an attempt fails.
- Discovery can retry after page reload; never automatically replay a timed-out capture/write. Keep the 105-second website capture timeout compatible with the existing connector's 90-second request timeout.
- All credentials remain in the extension's browser session. Never move them into the site, logs, repository, or site storage. Do not add unrestricted URL requests or new hosts.
- UI, category, comparison and reporting changes belong to the website only. Change the extension separately only if the 1C integration itself must change, with explicit compatibility and security review.
- Before releasing site changes, test configured-base discovery and capture against the unchanged 3.3.1 bridge, page reload, delayed discovery, timeout, previous-stock preservation, and 15-minute auto-refresh behavior. Changes to the stock module should retain the existing interface and cache-bust the website script if necessary.
