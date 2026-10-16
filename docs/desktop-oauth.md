# Desktop account boundary

Issue #36 implements independent main-process EVE native-client OAuth and token
storage. The operator-approved public client ID is copied only from the authorized
`CLIENT_ID` source constant; there is no client secret or legacy-state migration.
The listener uses exactly `http://127.0.0.1:5207/api/eve/callback`. A busy port fails
before opening the browser. Each attempt has random state and an S256 PKCE verifier;
only `esi-skills.read_skills.v1` is requested. Provider responses are size/time
bounded and redirects are refused. Callback content and diagnostics never echo
codes, tokens or provider messages.

`eve-accounts.v1.json` belongs solely to this GUI's main-process userData directory.
Per-character refresh tokens use Electron safeStorage (Windows DPAPI); an
unavailable or `basic_text` backend cannot save tokens. Access tokens live in main
memory only. Refresh rotation is written through an exclusive temporary file,
flushed and atomically renamed before subsequent verification or access-token
publication. Serialized account operations prevent refresh/forget races. Quit
cancels login/network operations and drains any already-started atomic write.
Forget removes the local entry before best-effort revocation. No credentials enter
preload results, renderer storage, fitting exports or diagnostics.

The account bridge exposes character ID, name and last successful sync time,
plus bounded control preferences and stable diagnostic codes. Startup sync is
off by default per character. The UI uses whole keyed messages in seven locales.
Account settings are a desktop-only subview of Settings; the browser fallback and
existing frozen Settings surface remain unchanged.

Host-authenticated skill snapshots are intentionally **unavailable** pending #39's
declared, merged contract. Renderer login is disabled; even a direct login IPC
call returns `HOST_UNAVAILABLE`. Sync returns that same safe state and never updates
lastSync, profiles or drafts. The independent main login/refresh lifecycle is
exercised only with synthetic providers in this change. No guessed Host adapter,
ESI skill-row DTO or successful import is supplied. The no-encryption notice
explains the one-shot limit once Host support becomes available; no import is
claimed today.

Public market settings persist opt-in independently, defaulting off. The GUI's
existing explicit `FITLAB_MARKET_CONSENT=esi-tranquility-average` launch flag is
retained only as the fallback when GUI provider preferences do not exist. A saved
UI preference, including opt-out, always overrides that flag; malformed preferences
fail closed. No configuration or token migration is performed. The fixed
ESI Tranquility `markets/prices` provider supplies `average_price` in ISK, labelled
as an average rather than a purchase quote, with existing timestamp/provenance and
fresh/cached/stale/missing states. Opt-out aborts outstanding price requests and
hides cached quotes. No account credential is sent to that public provider.

Tests use synthetic identities/tokens, provider responses and isolated GUI
profiles. The real Electron test exercises actual safeStorage encryption,
rotation, restart and metadata IPC using synthetic credentials and no live SSO
traffic. Review screenshots cover six account/settings states in all seven
locales and both themes, including every necessary scroll position; they are
separate from frozen reference images.
