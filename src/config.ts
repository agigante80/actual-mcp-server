import { z } from 'zod';
import { parseIdentityMap } from './auth/identity-map.js';
import { parseBudgetAcl } from './auth/budget-acl-parse.js';
import { parseStaticTokensConfig, staticTokensConfigured } from './auth/static-tokens.js';

/** #612: MCP_ALLOWED_HOSTS as a list: comma-separated, trimmed, lowercased, empties dropped. */
export function parseAllowedHostsList(value: string | undefined): string[] {
  return (value ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
}

// #466: the byte count body-parser will ACTUALLY enforce for MCP_HTTP_BODY_LIMIT, or
// null when the value must be refused. Mirrors `bytes.parse` (what body-parser uses)
// without importing that transitive package: floor(number * unit), units b and kb
// through pb in powers of 1024. Stricter than `bytes` in exactly the places `bytes`
// silently misreads: surrounding whitespace ("  512kb" is 512 bytes), trailing text
// ("10 potatoes" is 10), separators ("1,000" is 1), a decimal with no unit or with b
// ("1.5" is 1). The COMPUTED size is what is bounded, because a tiny fraction floors to
// a 0-byte cap (every request 413) and a huge value is Infinity, which body-parser 2.3.0
// accepts as NO cap at all: GHSA-v422-hmwv-36x6 by another route.
const BODY_LIMIT_UNITS: Record<string, number> = { b: 1, kb: 2 ** 10, mb: 2 ** 20, gb: 2 ** 30, tb: 2 ** 40, pb: 2 ** 50 };
const BODY_LIMIT_RE = new RegExp(`^(\\d+(?:\\.\\d+)?) *(${Object.keys(BODY_LIMIT_UNITS).join('|')})?$`, 'i');
export function parseStrictByteSize(value: string): number | null {
  const m = BODY_LIMIT_RE.exec(value);
  if (!m) return null;
  const unit = (m[2] ?? 'b').toLowerCase();
  if (unit === 'b' && m[1].includes('.')) return null;
  const n = Math.floor(parseFloat(m[1]) * BODY_LIMIT_UNITS[unit]);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export const configSchema = z.object({
  ACTUAL_SERVER_URL: z.string().url(),
  ACTUAL_PASSWORD: z.string().default(''),
  ACTUAL_BUDGET_SYNC_ID: z.string().optional(),
  // Optional per-budget encryption password (leave unset for unencrypted budgets)
  ACTUAL_BUDGET_PASSWORD: z.string().optional(),
  // #270: bound every upstream Actual API operation (api.init, downloadBudget,
  // sync, and each tool operation body) so a stalled call cannot hold the
  // process-global api mutex forever and hang all subsequent tool calls. On
  // timeout the operation rejects with a clear error, the mutex releases, and
  // later calls proceed. Default 30000ms (30s): generous for a healthy
  // init+download on a large budget, short enough that a stalled upstream
  // recovers in seconds instead of wedging the session. Set to 0 to disable the
  // bound (not recommended). A non-numeric or negative value falls back to the
  // default. `0` disables the bound. Any other positive value is clamped to the
  // range [250ms, 2147483647ms]:
  //   - Floor 250ms: a smaller positive value would time out real operations
  //     almost immediately (a self-inflicted DoS footgun, e.g. a typo'd `25`).
  //     Use `0` to disable deliberately rather than a tiny value.
  //   - Ceiling 2147483647ms (~24.8 days, the 32-bit setTimeout max): a larger
  //     value overflows setTimeout and silently clamps to 1ms, timing out
  //     everything.
  ACTUAL_OP_TIMEOUT_MS: z.string().default('30000').transform(val => {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n) || n < 0) return 30000;
    if (n === 0) return 0;
    return Math.min(Math.max(n, 250), 2147483647);
  }),

  /**
   * #407: a separate, larger bound for a budget IMPORT.
   *
   * An import is not a stalled operation, it is a legitimately long one: a large YNAB or zip
   * import runs for minutes. #394 made it a TRACKED load, so while it is in flight every other
   * session's lock acquisition waits for it and then fails at ACTUAL_OP_TIMEOUT_MS. Bounding a
   * five-minute import at the 30 second operation default therefore turned one tenant's import
   * into a process-wide stall, with every other session failing repeatedly for the duration.
   *
   * Same parse-and-clamp shape as ACTUAL_OP_TIMEOUT_MS, and the same escape hatch: 0 disables the
   * bound, which for an import means it can hold the process-global api mutex indefinitely (the
   * #393 P0 shape), so it is for diagnosis rather than production.
   *
   * The clamp floor is 250ms, the same as the operation timeout. It is deliberately NOT raised to
   * the operation timeout's configured VALUE: an earlier comment here claimed an import bound below
   * the general one was prevented, and it was not, so the claim is removed rather than left to
   * mislead. A smaller import bound is unusual but coherent (abandon imports sooner than ordinary
   * reads), and enforcing an ordering between two independently configured knobs at parse time
   * would need one to be parsed before the other.
   */
  ACTUAL_IMPORT_TIMEOUT_MS: z.string().default('600000').transform(val => {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n) || n < 0) return 600000;
    if (n === 0) return 0;
    return Math.min(Math.max(n, 250), 2147483647);
  }),
  /**
   * #619: a separate bound for BANK SYNC, the other operation that is long by nature.
   *
   * The provider call is awaited inside the api lock, and upstream's own bounds for it are longer
   * than the general 30 seconds: SimpleFIN 60 s for one account and 300 s for a batch, Pluggy.ai
   * 60 s, GoCardless none (@actual-app/api 26.11.0). At the general bound a sync upstream still
   * considered healthy was reported as "timed out" while its import kept running. The default is
   * upstream's longest bound for ONE provider request; an all-accounts sync over several providers
   * runs them in turn and can exceed it, which is why it is configurable. While it runs, a queued
   * write that waits longer than ACTUAL_OP_TIMEOUT_MS for the lock is rejected as never run (see
   * processWriteQueue), because a write landing after its client gave up gets retried and doubled. Same parse and clamp as the two bounds above; 0 disables it,
   * which lets one stalled provider hold the process-global api mutex indefinitely.
   */
  ACTUAL_BANK_SYNC_TIMEOUT_MS: z.string().default('300000').transform(val => {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n) || n < 0) return 300000;
    if (n === 0) return 0;
    return Math.min(Math.max(n, 250), 2147483647);
  }),
  // Escape hatch for #161: allow an http:// upstream even when an E2E encryption
  // password is set (e.g. an isolated Docker network where the hop is trusted).
  // Off by default so a plaintext upstream + encryption password is refused.
  ALLOW_INSECURE_UPSTREAM: z.string().optional().transform(val => val === 'true'),
  // #620: upstream @actual-app/api logs at its own info/debug level (sync chatter, and on every
  // import or bank sync a dump of each reconciled transaction) unless init is told otherwise.
  // Off by default; `=== 'true'` fails safe, since turning it on is what carries the risk.
  ACTUAL_API_VERBOSE: z.string().optional().transform(val => val === 'true'),
  MCP_BRIDGE_DATA_DIR: z.string().default('./actual-data'),
  // #332: where actual_budgets_export writes budget zips. A budget export is
  // megabytes of binary, so the tool returns a PATH plus metadata rather than
  // base64 in the tool result: inlining it would flood the model's context and
  // can exceed transport payload limits.
  //
  // Empty means "derive as <MCP_BRIDGE_DATA_DIR>/exports", resolved at call time
  // rather than baked in here. A literal default like './actual-data/exports'
  // would be resolved against the process CWD, which in the container is /app:
  // that path is root-owned and the runtime drops to the unprivileged `app` user,
  // so the very first export would fail with EACCES. The data dir is the one
  // location guaranteed to be both writable and persisted (Dockerfile chowns it
  // and it is a named volume), so exports belong under it.
  ACTUAL_EXPORT_DIR: z.string().default(''),
  MCP_BRIDGE_PORT: z.string().default('3600'),
  MCP_TRANSPORT_MODE: z.enum(['--http']).default('--http'),
  MCP_SSE_AUTHORIZATION: z.string().optional(),
  // #572: several static Bearer tokens, each with its own principal and budget
  // allow-list, as a JSON object keyed by principal:
  //   {"alice":{"tokenEnv":"MCP_TOKEN_ALICE","budgets":["Home"]}}
  // Only the SHAPE is checked here (both transports). The tokens themselves
  // (MCP_TOKEN_*) and the budget names are resolved by the HTTP server before it
  // binds (src/auth/static-tokens.ts). Unset or blank means the feature is off.
  MCP_STATIC_TOKENS: z
    .string()
    .optional()
    .superRefine((v: string | undefined, ctx: z.RefinementCtx) => {
      try {
        parseStaticTokensConfig(v);
      } catch (err) {
        // Safe by contract: names principals and variables, never a token value.
        ctx.addIssue({ code: 'custom', message: err instanceof Error ? err.message : String(err) });
      }
    }),
  // #242: explicit opt-out for the required-by-default HTTP auth gate. When auth
  // is unconfigured AND the bind is non-loopback, the server refuses to start
  // unless this is the exact string 'true'. Strict parse (only 'true' enables)
  // so a typo like 'yes'/'1' cannot silently leave the server open.
  MCP_ALLOW_UNAUTHENTICATED: z.string().optional().transform(val => val === 'true'),
  MCP_ENABLE_HTTPS: z.string().optional().transform(val => val === 'true'),
  // #612: extra hostnames the HTTP server accepts as Host (and as Origin in open
  // mode), comma-separated, additive to localhost, 127.0.0.1 and [::1]. Each entry
  // must already be in the form new URL() normalises a hostname to: no port, path,
  // scheme or wildcard, IPv6 bracketed, IPv4 dotted. Parsed to a lowercased array.
  MCP_ALLOWED_HOSTS: z
    .string()
    .optional()
    .superRefine((v: string | undefined, ctx: z.RefinementCtx) => {
      for (const entry of parseAllowedHostsList(v)) {
        let normalised: string | null = null;
        try {
          normalised = new URL(`http://${entry}`).hostname;
        } catch {
          // reported below
        }
        if (entry.includes('*') || normalised !== entry) {
          ctx.addIssue({
            code: 'custom',
            message: `MCP_ALLOWED_HOSTS entry "${entry}" is not a bare hostname (no port, path, scheme or wildcard; IPv6 in brackets)`,
          });
        }
      }
    })
    .transform(parseAllowedHostsList),
  MCP_HTTPS_CERT: z.string().optional(),
  MCP_HTTPS_KEY: z.string().optional(),
  // Explicit cap on incoming JSON request bodies (#168). Passed to
  // express.json({ limit }). Express accepts a byte string like '512kb' or '2mb'.
  // Default 512kb is generous headroom over the largest legitimate batch payload
  // while bounding the memory-exhaustion surface. Raise it for bulk-import jobs.
  // #466: validated HERE, because body-parser 2.3.0 throws an opaque TypeError at HTTP
  // startup on an unparseable limit (2.2.x silently ran with no cap), and some values
  // it still silently misreads. Refused, never defaulted away. stdio parses this file
  // too, so a bad value refuses stdio startup as well (as AUTH_BUDGET_ACL_CLAIM does).
  MCP_HTTP_BODY_LIMIT: z.string().default('512kb').refine(
    (v) => parseStrictByteSize(v) !== null,
    'MCP_HTTP_BODY_LIMIT must be a positive byte size such as 512kb, 1mb or 1048576 (units b, kb, mb, gb, tb, pb; ' +
      'no spaces around it, no separators; at least 1 byte and at most 9007199254740991 bytes) (#466)',
  ),
  MAX_CONCURRENT_SESSIONS: z.string().default('15').transform(val => parseInt(val, 10)),
  // #577: optional per-principal session cap under MAX_CONCURRENT_SESSIONS. Unset or empty means
  // no per-principal cap; an empty value in a compose file must not abort startup, which
  // z.coerce.number() would do (it turns '' into 0). Anything set must be a positive integer.
  MAX_SESSIONS_PER_PRINCIPAL: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      const v = (raw ?? '').trim();
      if (v === '') return undefined;
      if (/^[1-9]\d*$/.test(v)) return parseInt(v, 10);
      ctx.addIssue({
        code: 'custom',
        message: `MAX_SESSIONS_PER_PRINCIPAL must be a positive integer (unset or empty means no per-principal cap), got ${JSON.stringify(raw)}.`,
      });
      return z.NEVER;
    }),

  // --- Published tool surface (#483) ---
  // Which tools this process publishes AND dispatches. Names are validated, and an unknown
  // one aborts startup, by resolvePublishedToolNames (src/lib/toolsets.ts) in
  // actualToolsManager.initialize(), because the registry is only known there.
  //   MCP_TOOLSETS  comma list of toolsets and presets ('all' by default = every tool).
  //   MCP_TOOLS     extra individual tool names published on top of MCP_TOOLSETS.
  MCP_TOOLSETS: z.string().default('all'),
  MCP_TOOLS: z.string().default(''),
  // MCP_READ_ONLY drops every write-capable tool, and operators read it as a safety
  // promise, so it is parsed STRICTLY and in this one place: trimmed and case-insensitive
  // 'true' or 'false'; unset or empty is false; anything else ('1', 'yes', 'on', a typo)
  // refuses startup naming the value. The usual `=== 'true'` idiom is wrong here: it
  // fails SAFE for a flag that enables risk, but would fail OPEN for this one, silently
  // publishing every writer when an operator wrote MCP_READ_ONLY=1.
  MCP_READ_ONLY: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      const v = (raw ?? '').trim().toLowerCase();
      if (v === '' || v === 'false') return false;
      if (v === 'true') return true;
      ctx.addIssue({
        code: 'custom',
        message: `MCP_READ_ONLY must be "true" or "false" (case-insensitive; unset or empty means false), got ${JSON.stringify(raw)}.`,
      });
      return z.NEVER;
    }),

  // MCP_EXPERIMENTAL (ADR 0003, ADR 0004): comma list of experimental upstream features this
  // process enables; empty (the default) enables none. A tool of a feature that is not named is
  // neither published nor callable. Names are validated against the EXPERIMENTAL table by
  // resolvePublishedToolNames (src/lib/toolsets.ts), where an unknown name aborts startup.
  MCP_EXPERIMENTAL: z.string().default(''),

  // MCP_TOOL_SURFACE (#671) picks WHICH list of tools this process publishes: the compact
  // registry ('compact', the default since #680), the 85 legacy tools ('legacy', the opt-out),
  // or both ('all', for the test stacks). Trimmed and case-insensitive; anything else refuses startup naming the
  // value, like MCP_READ_ONLY. docs/explanation/compact-tool-surface.md has the design.
  MCP_TOOL_SURFACE: z
    .string()
    .optional()
    .transform((raw, ctx): 'legacy' | 'compact' | 'all' => {
      const v = (raw ?? '').trim().toLowerCase();
      if (v === '') return 'compact';
      if (v === 'legacy' || v === 'compact' || v === 'all') return v;
      ctx.addIssue({
        code: 'custom',
        message: `MCP_TOOL_SURFACE must be "legacy", "compact" or "all" (case-insensitive; unset or empty means compact), got ${JSON.stringify(raw)}.`,
      });
      return z.NEVER;
    }),

  // --- OIDC bearer auth (CF-5) ---
  // Set AUTH_PROVIDER=oidc to enable JWT validation (src/auth/bearer.ts).
  // When 'none' (default), the legacy MCP_SSE_AUTHORIZATION static Bearer token is used.
  AUTH_PROVIDER: z.enum(['none', 'oidc']).default('none'),
  // OIDC issuer URL (e.g. https://auth.example.com/realms/myrealm). Required when AUTH_PROVIDER=oidc.
  OIDC_ISSUER: z.string().optional(),
  // #244: escape hatch for a plaintext (http) OIDC issuer on a trusted network
  // (e.g. a LAN Casdoor for local testing). Off by default: an http issuer is
  // refused because a network attacker could swap the JWKS and forge tokens.
  // Set to 'true' ONLY when the issuer hop is genuinely trusted. Mirrors
  // ALLOW_INSECURE_UPSTREAM (#161). Loopback issuers never need this.
  OIDC_ALLOW_INSECURE_ISSUER: z.string().optional().transform(val => val === 'true'),
  // This server's resource identifier URL (e.g. https://actual-mcp.example.com). Required when AUTH_PROVIDER=oidc.
  OIDC_RESOURCE: z.string().optional(),
  // #245: extra accepted JWT audiences beyond OIDC_RESOURCE, comma-separated.
  // For IdPs that put the client-id (not the resource URI) in `aud`, e.g. Authentik.
  // Strict closed allowlist: the accepted set is OIDC_RESOURCE plus these; never a
  // wildcard. Default empty, so single-audience deployments are unchanged.
  OIDC_ACCEPTED_AUDIENCES: z.string().optional(),
  // #254: opt-in allowlist of cross-origin JWKS hosts, comma-separated `host` or
  // `host:port` entries (e.g. "www.googleapis.com" for a Google issuer). Raw string
  // here; parsed fail-fast by buildTrustedJwksHosts (oidc-discovery.ts) at the
  // composition root, per the #245 pattern. Default empty: same-origin only.
  OIDC_JWKS_TRUSTED_HOSTS: z.string().optional(),
  // #462: a DIRECT JWKS URL that bypasses OpenID discovery, for issuers that publish
  // no discovery document (Cloudflare Access: https://<team>.cloudflareaccess.com/cdn-cgi/access/certs).
  // Validated at startup by resolveDirectJwksUri with the same https / credentials /
  // origin-or-trusted-host rules as a discovered jwks_uri, plus no query or fragment.
  // When set, nothing is discovered, so there is no RFC 8414 document to re-serve.
  OIDC_JWKS_URI: z.string().optional(),
  // #462: where the bearer JWT is read from. 'cf-access-jwt-assertion' is Cloudflare's
  // documented pattern for an MCP server behind Access with Managed OAuth: the client's
  // bearer is opaque, the edge forwards a signed JWT in that header, and the origin must
  // validate it. In that mode Authorization is NEVER consulted (one source, one
  // verification, no fallback). Closed enum, default is today's behaviour.
  OIDC_TOKEN_SOURCE: z.enum(['authorization', 'cf-access-jwt-assertion']).default('authorization'),
  // Comma-separated required (enforced) scopes; also advertised (e.g. "read,write"). Optional.
  OIDC_SCOPES: z.string().optional(),
  // Comma-separated scopes advertised in discovery (scopes_supported) but not enforced. Optional.
  OIDC_SCOPES_SUPPORTED: z.string().optional(),
  // JSON map of principal → budget sync-ID list for per-user budget ACL.
  // Keys: email, sub, or "group:<name>". Values: array of sync IDs or ["*"] for all.
  // Example: {"alice@example.com":["budget-1"],"group:admin":["*"]}
  // Leave unset to allow all authenticated users to access all budgets.
  // #551: a SET value must parse, whatever AUTH_PROVIDER and AUTH_BUDGET_ACL_SOURCE
  // are. Unset and '' mean "no restrictions" and are not validated. Before this
  // refine an invalid value was parsed lazily at runtime and degraded to an empty
  // map, which the ACL read as "open": a typo granted every budget to every user.
  // The parser is a zero-import leaf so this file can call it (see its header).
  AUTH_BUDGET_ACL: z
    .string()
    .optional()
    .superRefine((v: string | undefined, ctx: z.RefinementCtx) => {
      if (v === undefined || v === '') return;
      try {
        parseBudgetAcl(v);
      } catch (err) {
        // The parser's message is safe by contract (variable name, problem class,
        // entry index and JSON type only; never a key, a value or JSON.parse's
        // echo of the input). Its own "AUTH_BUDGET_ACL: " prefix is dropped here
        // because the sentence already names the variable.
        const reason = (err instanceof Error ? err.message : String(err)).replace(/^AUTH_BUDGET_ACL: /, '');
        ctx.addIssue({
          code: 'custom',
          message:
            `AUTH_BUDGET_ACL is malformed (${reason}). ` +
            'Expected a JSON object mapping each principal to an array of budget sync ids, for example ' +
            '{"<email or sub>":["<sync id>"],"group:<name>":["*"]}. See docs/reference/configuration.md.',
        });
      }
    }),
  // #338: where the budget ACL comes from.
  //   'static' (default) = AUTH_BUDGET_ACL above, exactly as before.
  //   'actual'           = derived from the Actual server's own per-file access
  //                        list (`usersWithAccess` on getBudgets()).
  // Opt-in on purpose. Two reasons: it moves the authorization source from local
  // reviewable config to data the UPSTREAM server returns at runtime, and it only
  // functions when that server runs in multi-user (OpenID) mode. Defaulting to
  // 'static' means no existing deployment changes posture on upgrade.
  AUTH_BUDGET_ACL_SOURCE: z.enum(['static', 'actual']).default('static'),
  // #688: also offer each OIDC user the files Actual shares with them on ACTUAL_SERVER_URL, beside
  // the configured budgets. Opt-in; refused below unless AUTH_PROVIDER=oidc and the source is 'actual'.
  AUTH_BUDGET_DISCOVERY: z.enum(['true', 'false']).optional().transform(value => value === 'true'),
  // #338/#343: which token claim identifies the principal when
  // AUTH_BUDGET_ACL_SOURCE=actual. Default 'auto' walks Actual's OWN precedence
  // (preferred_username, login, email, id, sub) and matches the result against
  // Actual's `userName`.
  //
  // 'auto' is the default because it is the only setting that works out of the
  // box. v0.11.0 defaulted to 'sub', which is the correct identifier by OIDC
  // (the spec guarantees only `sub` is unique and never reassigned) and which
  // could nonetheless never match: Actual stores no `sub`, it stores the
  // precedence result in `user_name` plus a UUID of its own in `id`. See #343.
  //
  // Set a specific claim name to pin one trusted claim instead, which is worth
  // doing if your IdP lets users edit `preferred_username` or does not verify
  // `email`. Whatever you pin must be the same claim your IdP used to populate
  // Actual's `user_name`, or nothing will match.
  AUTH_BUDGET_ACL_CLAIM: z
    .string()
    .default('auto')
    .refine((v) => v === 'auto' || /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(v), 'AUTH_BUDGET_ACL_CLAIM must be "auto" or a simple claim name'),
  // #346: WHERE the identity claims are read from when AUTH_BUDGET_ACL_SOURCE=actual.
  //
  //   token    (default) the verified access-token payload. No network call.
  //   userinfo the IdP's UserInfo endpoint, which is the SAME document Actual
  //            derives user_name from (openid.ts calls client.userinfo()).
  //
  // Default stays `token` deliberately. `userinfo` is more likely to match, but it
  // makes the IdP a hard dependency of authorization: its downtime becomes a total
  // denial, and it requires the access token to carry the `openid` scope, which
  // this server does not require. Correctness that costs availability should be an
  // operator's explicit choice, not a silent upgrade.
  AUTH_BUDGET_ACL_IDENTITY_SOURCE: z.enum(['token', 'userinfo']).default('token'),
  // #346: bound on the UserInfo request, so a hanging IdP cannot stall the
  // authorization path. Same parse-and-clamp shape as ACTUAL_OP_TIMEOUT_MS, but it
  // has NO disable value: a request on the auth path with no timeout is how a slow
  // IdP becomes an outage. A non-numeric or out-of-range value falls back to 5000.
  AUTH_BUDGET_ACL_USERINFO_TIMEOUT_MS: z.string().default('5000').transform((val) => {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n) || n <= 0) return 5000;
    return Math.min(Math.max(n, 250), 60000);
  }),
  // #345: explicit `<sub>=<actual userName>` bindings, consulted BEFORE the claim
  // precedence and authoritative when the sub is present. See src/auth/identity-map.ts
  // for why it is keyed on `sub` and why a blank target is rejected.
  //
  // Validated here (not at first request) so a malformed binding is a startup
  // error naming the offending entry. The parsed Map is rebuilt on use rather
  // than stored on the config object, because this schema is also consumed by
  // drift tooling that expects plain values.
  AUTH_BUDGET_ACL_IDENTITY_MAP: z
    .string()
    .default('')
    .superRefine((v: string, ctx: z.RefinementCtx) => {
      try {
        parseIdentityMap(v);
      } catch (err) {
        // Surface the parser's own message. It names the offending entry, which
        // is the only part the operator can act on.
        const reason = err instanceof Error ? err.message : String(err);
        ctx.addIssue({
          code: 'custom',
          message:
            `AUTH_BUDGET_ACL_IDENTITY_MAP is malformed: ${reason}. ` +
            'Expected "<sub>=<actual userName>" entries separated by commas, for example ' +
            '"a1b2c3=jdoe,d4e5f6=asmith". See docs/reference/configuration.md.',
        });
      }
    }),
})
  .superRefine((cfg, ctx) => {
    if (cfg.AUTH_BUDGET_DISCOVERY) return;
    const required = z.string().min(1).safeParse(cfg.ACTUAL_BUDGET_SYNC_ID);
    if (!required.success) ctx.addIssue({ code: 'custom', path: ['ACTUAL_BUDGET_SYNC_ID'], message: required.error.issues[0].message });
  })
  // #688: discovery reads Actual's per-file access list, which only the OIDC + 'actual' pair resolves.
  .refine(
    cfg => !cfg.AUTH_BUDGET_DISCOVERY || (cfg.AUTH_PROVIDER === 'oidc' && cfg.AUTH_BUDGET_ACL_SOURCE === 'actual'),
    { path: ['AUTH_BUDGET_DISCOVERY'], message: 'Budget discovery requires AUTH_PROVIDER=oidc and AUTH_BUDGET_ACL_SOURCE=actual' },
  )
  // #343 UPGRADE GUARD. v0.11.0 and v0.11.1 shipped AUTH_BUDGET_ACL_CLAIM=sub as
  // the default AND the README told operators to keep it. That combination cannot
  // match anything: Actual stores no `sub`, so every principal resolves to zero
  // budgets and every user gets a 403 saying only "no budget access configured".
  //
  // Anyone who followed that advice has `sub` pinned in their .env, where it would
  // survive this upgrade and keep them locked out with the new default never
  // applying. Refusing to start is deliberately louder than a warning: a config
  // error names the problem and the fix at the moment of the upgrade, whereas the
  // alternative is a silent, total denial that already survived two releases
  // undetected. Scoped narrowly to the exact broken pair, so no other deployment
  // is affected.
  .refine(
    (cfg) => !(cfg.AUTH_BUDGET_ACL_SOURCE === 'actual' && cfg.AUTH_BUDGET_ACL_CLAIM === 'sub'),
    {
      path: ['AUTH_BUDGET_ACL_CLAIM'],
      message:
        'AUTH_BUDGET_ACL_CLAIM=sub cannot work with AUTH_BUDGET_ACL_SOURCE=actual: Actual does not store the ' +
        'OIDC sub. It derives a user_name from preferred_username/login/email/id/sub and generates its own ' +
        'unrelated userId, so matching sub denies every user. Use AUTH_BUDGET_ACL_CLAIM=auto (the default, ' +
        'which mirrors that precedence), or pin a claim that your IdP also used to populate Actual user_name. ' +
        'See #343.',
    },
  )
  // #572: static tokens are their own authentication mode. Under OIDC the verified
  // JWT decides the principal and AUTH_BUDGET_ACL the budgets, so a static token
  // would either be ignored or open a second door; refuse the pairing.
  .refine(
    (cfg) => !(cfg.AUTH_PROVIDER === 'oidc' && staticTokensConfigured(cfg.MCP_STATIC_TOKENS)),
    {
      path: ['MCP_STATIC_TOKENS'],
      message:
        'MCP_STATIC_TOKENS cannot be combined with AUTH_PROVIDER=oidc: under OIDC the verified token decides ' +
        'the principal and AUTH_BUDGET_ACL decides its budgets. Unset one of them (#572).',
    },
  )
  // When native TLS is enabled, both the cert and key paths must be provided.
  // MCP_ENABLE_HTTPS is transformed to a boolean above, so this object-level
  // refine sees the parsed value (a field-level refine would see the raw
  // string). Without this, httpServer's readFileSync(config.MCP_HTTPS_CERT!)
  // throws an opaque error at startup when a path is missing (#169).
  .refine(
    (cfg) => !cfg.MCP_ENABLE_HTTPS || (!!cfg.MCP_HTTPS_CERT && !!cfg.MCP_HTTPS_KEY),
    { message: 'MCP_ENABLE_HTTPS=true requires both MCP_HTTPS_CERT and MCP_HTTPS_KEY to be set.' },
  )
  // Refuse to send the E2E budget encryption password over a plaintext upstream
  // (#161, CWE-319). If ACTUAL_BUDGET_PASSWORD is set, the default upstream must
  // be https:// unless ALLOW_INSECURE_UPSTREAM=true is set explicitly.
  .refine(
    (cfg) => !cfg.ACTUAL_BUDGET_PASSWORD || cfg.ALLOW_INSECURE_UPSTREAM || !/^http:\/\//i.test(cfg.ACTUAL_SERVER_URL),
    { message: 'ACTUAL_BUDGET_PASSWORD (E2E encryption) must not be sent over an http:// upstream. Use https:// for ACTUAL_SERVER_URL, or set ALLOW_INSECURE_UPSTREAM=true to override (e.g. a trusted isolated network).' },
  )
  // #462: the assertion mode and the direct JWKS knob only mean something under
  // AUTH_PROVIDER=oidc. Under 'none' the static bearer branch authenticates, and
  // silently ignoring the knob would let an operator believe Cloudflare protects an
  // origin that the static token does. Refuse loudly.
  .refine(
    (cfg) => cfg.AUTH_PROVIDER === 'oidc' || (cfg.OIDC_TOKEN_SOURCE === 'authorization' && !cfg.OIDC_JWKS_URI),
    {
      path: ['OIDC_TOKEN_SOURCE'],
      message:
        'OIDC_TOKEN_SOURCE=cf-access-jwt-assertion and OIDC_JWKS_URI require AUTH_PROVIDER=oidc. Under ' +
        'AUTH_PROVIDER=none the static bearer token is what authenticates, so these settings would be ' +
        'silently ignored (#462).',
    },
  )
  // #462: the Access application token carries no `scope` claim, so any required
  // scope would make the bearer middleware answer 403 missing_required_scopes on EVERY request,
  // invisibly to the 401 tests. Refuse the pairing rather than ship a dead deployment.
  .refine(
    (cfg) => cfg.OIDC_TOKEN_SOURCE !== 'cf-access-jwt-assertion' || !(cfg.OIDC_SCOPES ?? '').trim(),
    {
      path: ['OIDC_SCOPES'],
      message:
        'OIDC_SCOPES must be empty with OIDC_TOKEN_SOURCE=cf-access-jwt-assertion: the Cloudflare Access ' +
        'assertion carries no scope claim, so every request would be refused with missing_required_scopes (#462).',
    },
  )
  // #462: the UserInfo identity source (#346) needs a resolved discovery document and
  // a bearer that the IdP's UserInfo endpoint accepts. With OIDC_JWKS_URI nothing is
  // discovered, and userinfo-identity.ts would fetch discovery on the REQUEST path
  // against a domain that does not publish it, denying every request with a log that
  // blames UserInfo (the #343 shape). In assertion mode the bearer is the assertion,
  // which Cloudflare's UserInfo does not accept. Either pairing is refused at startup.
  .refine(
    (cfg) => cfg.AUTH_BUDGET_ACL_IDENTITY_SOURCE !== 'userinfo' || (!cfg.OIDC_JWKS_URI && cfg.OIDC_TOKEN_SOURCE === 'authorization'),
    {
      path: ['AUTH_BUDGET_ACL_IDENTITY_SOURCE'],
      message:
        'AUTH_BUDGET_ACL_IDENTITY_SOURCE=userinfo cannot be combined with OIDC_JWKS_URI (no discovery ' +
        'document is fetched, so the UserInfo endpoint cannot be resolved) or with ' +
        'OIDC_TOKEN_SOURCE=cf-access-jwt-assertion (the bearer is the Cloudflare assertion, which the ' +
        "IdP's UserInfo endpoint does not accept). Use AUTH_BUDGET_ACL_IDENTITY_SOURCE=token (#462).",
    },
  );

export type Config = z.infer<typeof configSchema>;

function getConfig(): Config {
  const result = configSchema.safeParse(process.env);
  if (!result.success) {
    // Print the MESSAGE, not just the variable name. Every refine in this file
    // writes an explanation of what is wrong and how to fix it, and all of them
    // were being discarded here, so a validation failure read as "this var is
    // missing" even when it was present and merely invalid. Found while adding
    // the #343 upgrade guard, whose whole purpose is to explain itself.
    const missing = result.error.issues
      .map((i) => {
        const name = i.path.join('.') || '(config)';
        return i.message && i.message !== 'Required' ? `  • ${name}: ${i.message}` : `  • ${name}`;
      })
      .join('\n');
    console.error(
      `\n❌ Missing or invalid environment variables:\n${missing}\n\n` +
      `Set them in a .env file in the current directory, or export them before running.\n` +
      `Required: ACTUAL_SERVER_URL, ACTUAL_PASSWORD, ACTUAL_BUDGET_SYNC_ID\n` +
      `See: https://github.com/agigante80/actual-mcp-server\n`
    );
    process.exit(1);
  }
  return result.data;
}

const config = getConfig();
export default config;
