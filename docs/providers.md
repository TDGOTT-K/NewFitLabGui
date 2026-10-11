# SSO and market provider audit (#13)

Audited frozen, read-only public source: `eve_sso.py`, SSO routes/callback in
`server.py`, `character-manager.js`, `market_prices.py`, `item-price.js`,
`nengine_valuation.py` and `valuation-view.js`. No accounts, saved snapshots,
configuration containing credentials, or personal directories were read or copied.

## Findings and port decisions

| Legacy boundary | Valid design retained | Rejected or deferred |
| --- | --- | --- |
| SSO | Public native-app S256 PKCE, random state/verifier, ten-minute single-use transaction, issuer identity/scope verification, one-shot skill snapshot with provenance; no stored tokens | Old hardcoded client registration/callback and HTTP cookie/server ownership are not desktop registration. Generic token/identity reads are not size-bounded; pending transactions lack a count limit; ESI rows need strict validation. Do not copy browser redirect or write into the old library. |
| Market | Fixed public ESI Tranquility `average_price`, ISK, response size limit, duplicate/invalid type and price rejection, fetch time/provider headers/content hash, fresh/cached/stale/unavailable distinction, one-hour cache and thirty-second retry | Legacy auto-networking without GUI consent, raw exception strings crossing the boundary, renderer-local cache duplicating main cache. Reject redirects and stream-limit responses; missing `average_price` must not use `adjusted_price` or zero. |
| Valuation | Engine owns quantities, lines and totals; UI only formats results | Legacy `fit_valuation` / `character_skill_snapshot` operations are not declared by this GUI's `fit-eval-v1` Host. No renderer arithmetic, invented totals, or implied skill import/validation. |

## Delivered boundary

Electron main owns `MarketProvider`, fixed endpoint selection, consent, timeouts,
validation and the in-memory snapshot cache. Preload exposes only `ssoStatus()` and
`marketQuote(typeId)` from the trusted window's main frame. It does not accept a
provider URL, client ID, token, callback, file path or arbitrary IPC operation.
Failures expose stable codes, never provider bodies, headers beyond public dates,
or raw diagnostic text. Quote replies retain provider, timestamp, hash, currency,
price kind and cache state. Missing quotes remain null. An actual provider zero is
preserved; a network failure never creates one. Concurrent readers share a fetch.
Positive quotes below 0.01 ISK display as `<0.01 ISK`, never a rounded zero;
the unrounded provider amount remains in the quote response.
The cache respects an earlier provider expiry as well as the one-hour maximum.

Networking is **off by default**. Once the operator grants provider consent, set
`FITLAB_MARKET_CONSENT=esi-tranquility-average` in Electron main's launch environment.
This authorizes only the fixed public ESI endpoint, not OAuth or other network
destinations. Browser-only development/production cannot fetch prices. The item
information quote displays the source/time/cache status in its tooltip, including
stale or missing states. It is a unit market average, not a purchase quote.
Fit/library totals remain unavailable until a declared EngineClient operation exists.

SSO is intentionally disconnected pending [user inputs in #36](https://github.com/TDGOTT-K/NewFitLabGui/issues/36).
There is no OAuth listener, token exchange, authorization URL, account import or
token persistence in this delivery. The import action explains the missing inputs
without navigating or altering an existing draft. No legacy account migration runs.
Do not enable login merely by setting an old application's client ID. A subsequent
consented login implementation must keep tokens/verifiers exclusively in main,
bind/expire/limit one-shot PKCE transactions, strictly validate the issuer and skill
snapshot, and use a declared Host snapshot adapter. Prefer discarding tokens after
one-shot import; if persistence is required, use Electron `safeStorage` with an
available protected OS backend and fail closed (never plaintext or Linux
`basic_text`). Neither renderer storage nor Git may contain credentials or tokens.

Electron explicitly preserves `%APPDATA%/newfitlab-gui` (the existing package-name
Electron default) for both GUI and Chromium session data. It creates only this
directory; no legacy discovery,
copy or automatic migration occurs. Existing custom GUI profile/draft keys remain
GUI-only. Tests use deterministic synthetic provider responses and the fixed
`reference/fixture.json` GUI examples; no live network, accounts or real saves.
For an isolated/portable launch, main-only `FITLAB_GUI_DATA_ROOT` may name an
absolute parent directory; `newfitlab-gui` is still appended. Electron tests use
fresh temporary parents, clear market consent, and check GUI storage after restart.
