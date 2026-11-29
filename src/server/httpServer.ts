// src/server/httpServer.ts
import type { ActualMCPConnection } from '../lib/ActualMCPConnection.ts';
import express, { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import logger, { resolveRequestId } from '../logger.js';
import { registerPromptHandlers } from '../lib/promptHandlers.js';
import type { PromptDefinition } from '../prompts/registry.js';
import { attachTransportErrorLogger } from '../lib/transportErrorLogger.js';
import { SERVER_NAME } from '../lib/mcp-version.js';
import { createModuleLogger } from '../lib/loggerFactory.js';
import { getLocalIp } from '../utils.js';
import actualToolsManager from '../actualToolsManager.js';
import { probeActualLogin } from '../lib/remoteBudgetFiles.js';
import { getConnectionState, connectToActualForSession, shutdownActualForSession, shutdownActual, admitSession, releaseAdmission, isConnectionPoolEnabled } from '../actualConnection.js';
import { connectionPool, type EvictionReason } from '../lib/ActualConnectionPool.js';
import { clearSessionBudgetState, setSessionLivenessCheck, initialBudgetForSession, pinSessionBudget, isConfiguredBudget, isSelectableBudget, getBudgetRegistry, awaitWritesIdle } from '../lib/actual-adapter.js';
import { errorLogFields } from '../lib/errors.js';
import observability from '../observability.js';
import config from '../config.js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { TokenVerificationError, bearerChallenge, resourceMetadataEndpoint } from '../auth/bearer.js';
import { advertisedUrlFor } from '../lib/advertised-url.js';
import { createMcpAuth } from '../auth/setup.js';
import { resolveJwksSource, buildTrustedJwksHosts, setResolvedOidcMetadata } from '../lib/oidc-discovery.js';
import { createAssertionPromotionMiddleware } from '../lib/oidc-token-source.js';
import { isRootMetadataRequest, oidcResourceStartupWarnings, resourceMetadataPath, rootMetadataRewriteUrl } from '../lib/oidc-resource.js';
import { stripJoseCause } from '../lib/oidc-error-cause.js';
import { buildAcceptedAudiences } from '../lib/oidc-audiences.js';
import { parseScopeList } from '../lib/oidc-scopes.js';
import { budgetAclMiddleware } from '../auth/budget-acl.js';
import { resolveStaticTokens, matchBearerToken, LEGACY_STATIC_PRINCIPAL } from '../auth/static-tokens.js';
import { runAclPreflight } from '../auth/budget-acl-dynamic.js';
import { hostHeaderValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { resolveAllowedHosts } from '../lib/authPosture.js';
import { logSafeOrigin } from '../lib/budget-registry.js';
import type { HttpListenerFacts } from '../lib/startupRecord.js';
import * as https from 'node:https';
import { finished } from 'node:stream';
import * as fs from 'node:fs';

// AsyncLocalStorage for request context: moved to src/lib/requestContext.ts
// so adapter code can import it without a circular dependency on httpServer.
// Re-exported here for backward compatibility with any callers that imported
// `requestContext` from this module.
import { requestContext, type RequestStore } from '../lib/requestContext.js';
import { createShutdownGate, createShutdownHandler } from './shutdown.js';
import { recordSessionOwner, forgetSessionOwner, sessionOwnerMatches } from '../lib/session-owners.js';
import { buildToolListEntries } from '../lib/tool-list-entry.js';
import { executeToolCall, parseToolCallEnvelope } from '../lib/tool-output.js';
import { registerToolCallHandler } from '../lib/register-tool-call.js';

// #438 / #452: the init-failure classifier now lives in src/lib/init-failure.ts so BOTH
// transports can reach it (stdio could not, which was the whole of #452). Re-exported here
// unchanged so existing importers and tests are unaffected.
import { classifyInitFailure, type InitFailureCause } from '../lib/init-failure.js';
import { createHttpErrorHandler } from './httpErrorHandler.js';

export { classifyInitFailure };
export type { InitFailureCause };

const httpLog = createModuleLogger('HTTP');

export { requestContext };

// Resolve the authenticated principal for the per-principal budget preference
// (#189). OIDC: the verified JWT subject. A MCP_STATIC_TOKENS token (#572): its
// own principal, set by authenticateRequest on a match. Legacy static bearer: a
// single shared identity (all its callers are the same user). Auth-disabled:
// undefined, so the preference simply no-ops. Never derived from a
// client-supplied value.
function resolvePrincipal(req: Request): string | undefined {
  if (config.AUTH_PROVIDER === 'oidc') {
    return (req as Request & { auth?: { subject?: string } }).auth?.subject;
  }
  const staticPrincipal = (req as Request & { staticPrincipal?: string }).staticPrincipal;
  if (staticPrincipal) return staticPrincipal;
  return config.MCP_SSE_AUTHORIZATION ? LEGACY_STATIC_PRINCIPAL : undefined;
}

// #577: the principal MAX_SESSIONS_PER_PRINCIPAL caps, decided by HOW the request authenticated,
// never by the principal string (an OIDC subject that happens to read "static-bearer" is capped).
// OIDC: the verified subject. A MCP_STATIC_TOKENS token: its own principal. Exempt, so bounded by
// the global cap alone: the legacy MCP_SSE_AUTHORIZATION token, which every holder shares (capping
// it would silently lower the effective global cap on every single-token deployment), and an
// unauthenticated request, which has no principal.
function capPrincipal(req: Request): string | undefined {
  if (config.AUTH_PROVIDER === 'oidc') {
    return (req as Request & { auth?: { subject?: string } }).auth?.subject;
  }
  return (req as Request & { staticPrincipal?: string }).staticPrincipal;
}

/** Idle keep-alive for the HTTP listener, in milliseconds. */
export const HTTP_KEEP_ALIVE_TIMEOUT_MS = 65000;

/**
 * #632: a SIGTERM or SIGINT shutdown that has not finished by then exits 1. Under Docker's
 * default 10s stop grace, so the process ends itself before the SIGKILL.
 */
const SHUTDOWN_DEADLINE_MS = 8000;

function requestBudgetAccess(req: Request): Pick<RequestStore, 'allowedBudgets' | 'discoveredBudgets'> {
  const { allowedBudgets, discoveredBudgets } = req as Request & RequestStore;
  return { allowedBudgets, discoveredBudgets };
}

export async function startHttpServer(
  mcp: ActualMCPConnection,
  port: number,
  httpPath: string,
  capabilities: Record<string, object>,          // was passed by index.ts
  implementedTools: string[],                    // was passed by index.ts
  serverDescription: string,                     // was passed by index.ts
  instructions: string,                          // was passed by index.ts (#560: built once there)
  toolSchemas: Record<string, unknown>,              // was passed by index.ts
  version: string,                               // server version from package.json
  bindHost = 'localhost',                        // #239: interface to bind; forwarded to listen()
  advertisedUrl?: string,
  onListening?: (facts: HttpListenerFacts) => void, // #623: index.ts logs sys_startup from here
  outputSchemas: Record<string, unknown> = {},       // #642: published outputSchema per covered tool
  offeredPrompts: readonly PromptDefinition[] = [],  // #660: resolved once in index.ts; LAST so positional callers still compile
) {
  // #572: resolve MCP_STATIC_TOKENS (token variables, budget names) before anything
  // binds, so a bad entry refuses startup like an unreadable TLS key. The registry is
  // read outside any request context, so it is the full, unfiltered list. config.ts
  // already refused the variable under OIDC, where these entries are never consulted.
  const bearerEntries = config.AUTH_PROVIDER === 'oidc'
    ? []
    : resolveStaticTokens(config.MCP_STATIC_TOKENS, process.env, getBudgetRegistry(), config.MCP_SSE_AUTHORIZATION);
  const staticPrincipals = bearerEntries.filter((e) => e.allowedBudgets);

  // #612: the ONE open-mode predicate, shared by the Host/Origin guard below and
  // checkAuth's no-token branch, so the two can never disagree.
  const openMode = config.AUTH_PROVIDER !== 'oidc' && bearerEntries.length === 0;

  // #632: the signal handler (registered at the end of this function). Created here so the 503
  // gate below can read it; `listener` and `cleanup` are defined later and only read at signal time.
  const shutdownHandler = createShutdownHandler({
    closeListener: () => { listener.close(); listener.closeIdleConnections(); },
    awaitInFlight: async () => {
      while (shutdownGate.inFlight() > 0) await new Promise((r) => setTimeout(r, 25));
      await awaitWritesIdle();
    },
    cleanup: () => cleanup(),
    exit: (code) => process.exit(code),
    logger,
    deadlineMs: SHUTDOWN_DEADLINE_MS,
  });

  const shutdownGate = createShutdownGate(shutdownHandler, httpPath);

  const app = express();
  // #632: once a shutdown starts, every new request gets 503 and its connection is closed, so no
  // request starts after its session is gone. Mounted first to cover every route; the requests it
  // admits are counted so the shutdown waits for them.
  app.use(shutdownGate.middleware);
  // #612: DNS rebinding protection, mounted first so it covers every route (/health,
  // /metrics, /.well-known/* and OPTIONS included). It reads req.headers.host only,
  // never X-Forwarded-Host or req.hostname, so a proxy header cannot bypass it.
  // #615: the host this server prints as its own URL is accepted too (open mode only).
  let advertisedHost: string | undefined;
  try { advertisedHost = advertisedUrl ? new URL(advertisedUrl).hostname : undefined; } catch {
    logger.warn(`[HTTP] Advertised URL ${advertisedUrl} does not parse; its host is not accepted. Check MCP_BRIDGE_PUBLIC_HOST (a bare host or IP, no scheme or port).`);
  }
  // MCP_BRIDGE_PUBLIC_HOST=https://nas.lan parses to the hostname "https": say so rather than
  // accept it silently. A scheme or path always carries a "/"; a port already fails the parse.
  const publicHost = process.env.MCP_BRIDGE_PUBLIC_HOST?.trim().toLowerCase();
  if (advertisedHost && publicHost?.includes('/')) {
    logger.warn(`[HTTP] MCP_BRIDGE_PUBLIC_HOST (${publicHost}) did not parse to a host name (got ${advertisedHost}). Set a bare host or IP, no scheme or port.`);
  }
  const allowedHosts = resolveAllowedHosts({ openMode, allowedHosts: config.MCP_ALLOWED_HOSTS, bindHost, advertisedHost });
  if (allowedHosts) {
    const rejectHost = (req: Request, reason: 'host' | 'origin', value: string) =>
      logger.warn('[HTTP] Rejected request: hostname not allowed (DNS rebinding protection, #612)', {
        header: reason, hostname: value.slice(0, 253), path: req.path,
      });
    const sdkHostCheck = hostHeaderValidation(allowedHosts);
    app.use((req, res, next) => {
      let passed = false;
      sdkHostCheck(req, res, () => { passed = true; });
      if (passed) { next(); return; }
      // The SDK middleware is synchronous: it already answered 403.
      let hostname = String(req.headers.host ?? '');
      try { hostname = new URL(`http://${hostname}`).hostname; } catch { /* log the raw value */ }
      rejectHost(req, 'host', hostname);
    });
    if (openMode) {
      // The SDK checks Host only. In open mode a browser Origin must also be an allowed
      // hostname; an absent Origin (non-browser clients) passes. Comparing Origin to Host
      // would not help: under rebinding both carry the attacker's name. /.well-known/* is
      // exempt because the metadata router serves it with open CORS for public reads.
      app.use((req, res, next) => {
        const origin = req.headers.origin;
        if (origin === undefined || req.path.startsWith('/.well-known/')) { next(); return; }
        let hostname: string | null = null;
        try { hostname = origin === 'null' ? null : new URL(origin).hostname; } catch { hostname = null; }
        if (hostname !== null && allowedHosts.includes(hostname)) { next(); return; }
        rejectHost(req, 'origin', hostname ?? 'null');
        res.status(403).json({ jsonrpc: '2.0', error: { code: -32000, message: `Invalid Origin: ${hostname ?? 'null'}` }, id: null });
      });
    }
    if (openMode && config.MCP_ALLOWED_HOSTS.length === 0 && (bindHost === '0.0.0.0' || bindHost === '::')) {
      logger.info(`[HTTP] Accepting Host ${allowedHosts.join(', ')} only (DNS rebinding protection, #612). Reach this server by another name? Add it to MCP_ALLOWED_HOSTS.`);
    }
  }
  // Explicit body-size cap (#168). An oversized payload is rejected with HTTP 413
  // rather than buffered unbounded. Tunable via MCP_HTTP_BODY_LIMIT (default 512kb).
  // GHSA-27r3-jxmh-p828 (#633): body-parser below 2.4.0 can crash the process on trailing
  // bytes after a compressed body. No MCP client sends compressed request bodies, so
  // `inflate: false` refuses them with 415 before any decompression stream exists. Kept after
  // body-parser 2.4.0 too: decompression is attack surface no client uses. `inflate` stays after
  // `limit`, which the #168 source test anchors on.
  app.use(express.json({ limit: config.MCP_HTTP_BODY_LIMIT, inflate: false }));
  const scheme = config.MCP_ENABLE_HTTPS ? 'https' : 'http';

  // --- OIDC bearer auth (CF-5; built in since #634) ---
  // When AUTH_PROVIDER=oidc, validate JWTs and enforce budget ACL.
  // When AUTH_PROVIDER=none (default), the existing static Bearer token check applies.
  let mcpAuth: ReturnType<typeof createMcpAuth> = null;
  if (config.AUTH_PROVIDER === 'oidc') {
    mcpAuth = createMcpAuth();   // throws if OIDC_ISSUER / OIDC_RESOURCE missing or malformed (#461)
    // #461: advisories only (the validator inside createMcpAuth already refused anything
    // fatal). Compared against the ADVERTISED path, not the listen path: OIDC_RESOURCE is
    // the public URL, and a reverse proxy may rewrite the path in between.
    for (const w of oidcResourceStartupWarnings({ resource: config.OIDC_RESOURCE, advertisedUrl, httpPath })) logger.warn(w);
    if (mcpAuth) {
      // #473: clients that skip the path-specific RFC 9728 discovery URL (e.g. Google Gemini)
      // fetch /.well-known/oauth-protected-resource at the root. When OIDC_RESOURCE has a path,
      // rewrite those requests onto the path-specific route so the router serves the identical
      // document and CORS headers in-process. The target is fixed at startup from
      // OIDC_RESOURCE, never taken from the request; the match rule is isRootMetadataRequest.
      // Mounted inside `if (mcpAuth)` and before the router, so `none` mode never gets it and
      // clients reach it without a token.
      const metadataTarget = config.OIDC_RESOURCE ? resourceMetadataPath(config.OIDC_RESOURCE) : null;
      if (metadataTarget) {
        app.use((req, _res, next) => {
          if (isRootMetadataRequest(req.method, req.path)) req.url = rootMetadataRewriteUrl(req.url, metadataTarget);
          next();
        });
      }
      // Serve RFC 8707 Protected Resource Metadata (/.well-known/oauth-protected-resource/...)
      app.use(mcpAuth.protectedResourceMetadataRouter());
      // Protect ALL httpPath routes with JWT validation + budget ACL
      const requiredScopes = parseScopeList(config.OIDC_SCOPES);

      // #245: the strict, closed audience allowlist (OIDC_RESOURCE plus any
      // explicitly configured OIDC_ACCEPTED_AUDIENCES). jose treats the array as
      // match-any membership, so an IdP that puts the client-id in `aud` works
      // while an `aud` outside the set is still rejected (#160 preserved). No
      // wildcard, empties filtered; default is exactly [OIDC_RESOURCE].
      const acceptedAudiences = buildAcceptedAudiences(config.OIDC_RESOURCE, config.OIDC_ACCEPTED_AUDIENCES);
      // #245: fail closed if the allowlist is empty (e.g. a whitespace-only
      // OIDC_RESOURCE that passes the truthy check in setup.ts but trims away).
      // Never fall through to "no audience option", which would disable the #160
      // audience check and accept any aud from the trusted issuer.
      if (acceptedAudiences.length === 0) {
        throw new Error(
          'OIDC mode requires a non-empty OIDC_RESOURCE (the JWT audience). Refusing to start ' +
            'without audience enforcement, which would allow cross-relying-party token replay (#160/#245).',
        );
      }

      // Our own jose-based JWT verifier. It predates #634: mcp-auth's built-in verifier ran a
      // strict PKCE/discovery validation that failed when the IdP (e.g. Casdoor before v2.316.1)
      // did not advertise code_challenge_methods_supported in its discovery document.
      // #244: resolve the JWKS URI from the issuer's OpenID discovery document
      // instead of a hardcoded `${OIDC_ISSUER}/.well-known/jwks` (which 404s for
      // most IdPs). discoverJwksUri fetches discovery once at startup and fails
      // closed on a non-https issuer, a cross-origin redirect, a missing/invalid
      // jwks_uri, or a jwks_uri on a different host than the issuer. jose's
      // createRemoteJWKSet then fetches the keys lazily and caches them.
      // #254: opt-in cross-origin JWKS trusted hosts (e.g. Google serves keys from
      // www.googleapis.com). Parsed fail-fast here at the composition root and
      // threaded as a parameter; empty (the default) keeps same-origin-only.
      // #462: ONE decision on where the keys come from. With OIDC_JWKS_URI set the URL
      // is validated (same rules as a discovered jwks_uri, plus no query or fragment)
      // and NOTHING is fetched, so `oidcMetadata` is null: there is no discovery
      // document to publish or re-serve, and this block does not branch on the knob.
      const { jwksUri, metadata: oidcMetadata } = await resolveJwksSource({
        issuer: config.OIDC_ISSUER,
        allowInsecure: config.OIDC_ALLOW_INSECURE_ISSUER,
        trustedHosts: buildTrustedJwksHosts(config.OIDC_JWKS_TRUSTED_HOSTS),
        directJwksUri: config.OIDC_JWKS_URI,
      });
      if (oidcMetadata !== null) {
      // #346: publish the startup-validated document so the ACL's UserInfo path can
      // reuse it instead of re-fetching discovery on the authorization path with a
      // different (empty) trusted-hosts list.
      setResolvedOidcMetadata(oidcMetadata);
      // #285: serve RFC 8414 OAuth Authorization Server Metadata at this origin so
      // mcp-remote and Claude.ai's native OAuth connector can discover the IdP's
      // token_endpoint. We already serve RFC 9728 protected-resource metadata (whose
      // authorization_servers points at the IdP), but several clients resolve the
      // oauth-authorization-server well-known path against the RESOURCE server root,
      // and some IdPs (e.g. Authentik) do not expose it where those clients look.
      // The document is the IdP's own public discovery doc, fetched ONCE above (so no
      // request-path fetch and no SSRF surface) and re-served verbatim as a BARE JSON
      // object. Never emit a {jsonrpc,result} envelope on a well-known metadata path:
      // that shape is not RFC-compliant and would break client parsing (the server-info
      // probe was moved off this reserved path to /mcp-info as a bare object in #286).
      // Unauthenticated by design: a client reads this before it holds a token, so it is
      // registered here, before the bearer-auth middleware, and only when
      // AUTH_PROVIDER=oidc (this block).
      app.get('/.well-known/oauth-authorization-server', (_req, res) => {
        res.json(oidcMetadata);
      });
      }
      const jwks = createRemoteJWKSet(new URL(jwksUri));
      const customJwtVerify = async (token: string) => {
        // Enforce the audience claim (#160, OWASP A07). Without it, any
        // signature-valid token from the trusted issuer is accepted, so a token
        // minted for a different relying party in a shared IdP tenant can be
        // replayed against this server. The accepted set is the strict allowlist
        // built above (#245: OIDC_RESOURCE plus configured extras); it is always
        // non-empty because OIDC_RESOURCE is required in OIDC mode, so the spread
        // is defensive. jose throws ERR_JWT_CLAIM_VALIDATION_FAILED on a missing
        // or out-of-set aud.
        //
        // #244: map a jose verification failure (expired, malformed, wrong aud,
        // bad signature) to TokenVerificationError so the bearer
        // middleware (src/auth/bearer.ts) returns a clean 401 with a WWW-Authenticate header instead of
        // re-throwing the raw jose error as a 500. #463: pass a STRIPPED cause
        // (code, claim, reason only), never the jose error itself: outside
        // production showErrorDetails serialises the cause into the 401 body, and
        // jose's claim errors carry the decoded token as an own property.
        let payload: Awaited<ReturnType<typeof jwtVerify>>['payload'];
        try {
          ({ payload } = await jwtVerify(token, jwks, {
            issuer: config.OIDC_ISSUER,
            // Guaranteed non-empty by the startup guard above, so audience is
            // always enforced (#160/#245); never omit it.
            audience: acceptedAudiences,
          }));
        } catch (err) {
          throw new TokenVerificationError('invalid_token', stripJoseCause(err));
        }
        // #244: require a usable `sub`. authenticateRequest (#163) and budget-acl
        // key authorization on req.auth.subject, so a token with no string `sub`
        // cannot be mapped to a principal. Reject it here as an invalid token (a
        // clean 401) rather than letting it through to a downstream subject check.
        if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
          throw new TokenVerificationError('invalid_token');
        }
        const rawAud = payload.aud;
        const audience = Array.isArray(rawAud) ? rawAud : (rawAud ? [rawAud] : []);
        const rawScope = typeof payload.scope === 'string' ? payload.scope : '';
        return {
          token,
          // #244: populate subject from the JWT `sub` claim (guaranteed a non-empty
          // string by the check above). The bearer middleware sets req.auth to exactly this
          // object, and authenticateRequest (#163) plus budget-acl.ts key off
          // req.auth.subject; without it OIDC mode rejects every request.
          subject: payload.sub,
          issuer: payload.iss ?? config.OIDC_ISSUER!,
          clientId: audience[0] ?? '',
          audience,
          scopes: rawScope ? rawScope.split(' ') : [],
          expiresAt: payload.exp,
          claims: payload as Record<string, unknown>,
        };
      };

      // #462: with OIDC_TOKEN_SOURCE=cf-access-jwt-assertion the signed JWT Cloudflare
      // forwards in that header is promoted into `Authorization` BEFORE bearerAuth
      // reads it, and the opaque client bearer is discarded. With the default source
      // this middleware is the identity function. Never log headers on this path.
      app.use(
        httpPath,
        createAssertionPromotionMiddleware(config.OIDC_TOKEN_SOURCE),
        mcpAuth.bearerAuth(customJwtVerify, {
          resource: config.OIDC_RESOURCE,
          // Audience (aud=clientId) is enforced inside customJwtVerify via jose's
          // jwtVerify audience option (#160), not here.
          requiredScopes,
          showErrorDetails: process.env.NODE_ENV !== 'production',
        }),
        budgetAclMiddleware as express.RequestHandler,
      );
      logger.info(`[OIDC] JWT authentication enabled. Issuer: ${logSafeOrigin(config.OIDC_ISSUER ?? '')}`);
      // #462 audit line: which header carries the JWT and where the keys come from.
      logger.info('[OIDC] token source and JWKS mode', {
        tokenSource: config.OIDC_TOKEN_SOURCE,
        jwksMode: config.OIDC_JWKS_URI ? `direct: ${jwksUri}` : 'discovered',
      });
    }
  }

  const transports = new Map<string, StreamableHTTPServerTransport>();
  const sessionInitPromises = new Map<string, Promise<void>>();  // Track session init completion
  // #438: why a session is NOT in `transports`. Closure-scoped like its two
  // siblings above, so repeated startHttpServer calls (which the unit tests make)
  // never share state and no reset export is needed. PEEK-ONLY: no reader deletes,
  // and the TTL is the sole reaper. Consume-on-read was rejected because two
  // concurrent requests on one session id would race for the single record and the
  // loser would silently get the generic 404, restoring this bug at random.
  const INIT_FAILURE_TTL_MS = 60_000;
  const INIT_FAILURE_MAX = 1000;
  // #550: the record carries the principal that initiated the session (the same value
  // recordSessionOwner stores on success) and is served only to that principal. A failed
  // init records no owner in session-owners.ts, and the POST cause branch runs before the
  // ownership guard, so without this ANY authenticated principal presenting the id got
  // the cause reply for 60 s, which contradicts the unknown-id equivalence #529 gives
  // initialized sessions. Under a static bearer or no auth every caller is the same
  // principal, so those deployments keep the #438 behaviour unchanged.
  const sessionInitFailures = new Map<string, { cause: InitFailureCause; sentence: string; at: number; owner: string | undefined }>();
  const rememberInitFailure = (sid: string, err: unknown, owner: string | undefined): void => {
    const now = Date.now();
    for (const [k, v] of sessionInitFailures) {
      if (now - v.at > INIT_FAILURE_TTL_MS) sessionInitFailures.delete(k);
    }
    // FIFO once capped. A failed init creates no pool entry, so onSessionEvicted
    // never fires for these and nothing else would ever reap them.
    while (sessionInitFailures.size >= INIT_FAILURE_MAX) {
      const oldest = sessionInitFailures.keys().next().value;
      if (oldest === undefined) break;
      sessionInitFailures.delete(oldest);
    }
    sessionInitFailures.set(sid, { ...classifyInitFailure(err), at: now, owner });
  };
  /**
   * Peek. Never deletes. Returns undefined once the TTL has elapsed, and (#550) for a
   * principal other than the one that initiated the session: the caller then falls
   * through to the reply an unknown id gets, and the record is neither consumed nor
   * extended. Strict equality, like sessionOwnerMatches.
   */
  const peekInitFailure = (sid: string, principal: string | undefined): { cause: InitFailureCause; sentence: string } | undefined => {
    const rec = sessionInitFailures.get(sid);
    if (!rec) return undefined;
    if (Date.now() - rec.at > INIT_FAILURE_TTL_MS) return undefined;
    if (rec.owner !== principal) return undefined;
    return { cause: rec.cause, sentence: rec.sentence };
  };

  // safe fallback if index didn't provide implementedTools
  const toolsList: string[] = Array.isArray(implementedTools) ? implementedTools : [];

  // #379: one resolver, one builder, for all THREE tools/list paths below: the SDK handler,
  // the no-session LobeChat compatibility path, and the expired-session LobeChat discovery
  // shim. They each assembled the payload independently, so anything added to the published
  // surface had to be added three times, and the shim was in fact missed on the first pass.
  const resolveToolMeta = (name: string) => ({
    description: actualToolsManager.getTool(name)?.description,
    schema:
      (toolSchemas && toolSchemas[name]) ||
      (actualToolsManager as unknown as { getToolSchema?: (n: string) => unknown })?.getToolSchema?.(name),
    outputSchema: Object.hasOwn(outputSchemas, name) ? outputSchemas[name] : undefined,
  });

  // Session liveness and idle timing are owned solely by the connection pool
  // (#167). httpServer no longer runs its own idle timer or activity map; it
  // owns only the transport objects. When the pool removes a session (idle
  // sweep or explicit close) it fires this eviction listener, which tears down
  // the matching transport in the same window. This is what keeps the two
  // tables from drifting: no "alive in httpServer, dead in the pool" state, and
  // no transport object left behind for a session the client abandoned.
  // #530: the pool also reaps a session it has no entry for (an infra-error drop
  // recycles the entry without evicting the transport) once it goes one idle
  // window without a served request, with reason `orphaned`; same teardown. The
  // body is synchronous on purpose: the pool walks its registrations in one pass.
  connectionPool.onSessionEvicted(teardownSession);
  // #564: a session's selected budget lives as long as its transport. A selection
  // committed after teardown (a switch in flight across it) is dropped by the adapter.
  setSessionLivenessCheck((id) => transports.has(id));
  function teardownSession(sessionId: string, reason: EvictionReason): void {
    const transport = transports.get(sessionId);
    if (transport) {
      try {
        (transport as unknown as { close?: () => void }).close?.();
      } catch (err) {
        logger.debug(`[SESSION] Error closing transport for ${reason} session ${sessionId} (ignoring): ${err}`);
      }
    }
    transports.delete(sessionId);
    sessionInitPromises.delete(sessionId);
    forgetSessionOwner(sessionId);
    clearSessionBudgetState(sessionId);
    connectionPool.forgetSession(sessionId);
    logger.info(`[SESSION] Transport torn down for ${reason} session: ${sessionId}`);
  }

  // Authentication middleware
  const authenticateRequest = (req: Request, res: Response): boolean => {
    // OIDC mode: verify the request principal directly rather than inferring auth
    // from configuration (#163, OWASP A07). The bearerAuth() middleware (src/auth/bearer.ts)
    // populates req.auth.subject on a verified request; if it is absent the
    // request was NOT authenticated (middleware skipped/unmounted/null-auth), so
    // we must reject instead of trusting that "config says OIDC".
    if (config.AUTH_PROVIDER === 'oidc') {
      const subject = (req as Request & { auth?: { subject?: string } }).auth?.subject;
      if (subject) return true;
      logger.warn(`[OIDC] Rejected request with no verified principal (req.auth.subject missing) from ${req.ip || req.connection.remoteAddress}`);
      res.set('WWW-Authenticate', bearerChallenge({ metadataUrl: config.OIDC_RESOURCE ? resourceMetadataEndpoint(config.OIDC_RESOURCE).href : undefined }));
      res.status(401).json({ error: 'Unauthorized: OIDC authentication required' });
      return false;
    }

    // Static Bearer token mode (default): MCP_SSE_AUTHORIZATION and/or MCP_STATIC_TOKENS
    // (#572). Only when NEITHER is configured is every request allowed. Static tokens are
    // authentication, so MCP_ALLOW_UNAUTHENTICATED (a posture opt-out for the no-auth
    // case) does not relax this.
    if (openMode) {
      return true;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader) {
      logger.warn(`[HTTP] Unauthorized request from ${req.ip || req.connection.remoteAddress}: Missing Authorization header`);
      res.set('WWW-Authenticate', bearerChallenge());
      res.status(401).json({ error: 'Unauthorized: Missing Authorization header' });
      return false;
    }

    // Check for Bearer token format
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      logger.warn(`[HTTP] Unauthorized request from ${req.ip || req.connection.remoteAddress}: Invalid Authorization header format`);
      res.set('WWW-Authenticate', bearerChallenge({ error: 'invalid_request' }));
      res.status(401).json({ error: 'Unauthorized: Invalid Authorization header format. Expected "Bearer <token>"' });
      return false;
    }

    // Constant-time comparison to defeat timing oracles (#157): matchBearerToken
    // compares SHA-256 digests with timingSafeEqual against every configured token,
    // static and legacy, with no early exit (#572).
    const hit = matchBearerToken(match[1], bearerEntries);

    if (!hit) {
      logger.warn(`[HTTP] Unauthorized request from ${req.ip || req.connection.remoteAddress}: Invalid token`);
      res.set('WWW-Authenticate', bearerChallenge({ error: 'invalid_token' }));
      res.status(401).json({ error: 'Unauthorized: Invalid token' });
      return false;
    }

    // A static principal carries its resolved allow-list into the requestContext.run
    // calls below, where the adapter's ACL chokepoints read it. The legacy token sets
    // neither field: principal 'static-bearer', unrestricted, exactly as before #572.
    if (hit.allowedBudgets) {
      (req as Request & { staticPrincipal?: string }).staticPrincipal = hit.principal;
      (req as Request & { allowedBudgets?: string[] }).allowedBudgets = [...hit.allowedBudgets];
    }
    return true;
  };

  // Create a fresh Server instance per session
  function createServerInstance() {
    // ensure capabilities.tools is an object mapping tool name -> {}
    const capabilitiesObj = capabilities && Object.keys(capabilities).length
      ? capabilities
      : { tools: toolsList.reduce((acc: Record<string, object>, n: string) => { acc[n] = {}; return acc; }, {}), prompts: {}, completions: {} };

    // Only the two ServerOptions the MCP spec defines (#560). tools/list is served by the
    // request handler, not by these options; the SDK ignored the extra keys this once passed.
    const serverOptions = {
      instructions,
      capabilities: capabilitiesObj,
    };

    const server = new Server(
      {
        name: SERVER_NAME,
        version: version || "0.1.0",
      },
      serverOptions
    );
    attachTransportErrorLogger(server, 'http');

    // List tools handler
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      logger.debug('[TOOLS LIST] Listing available tools');
      logger.debug(`[TOOLS LIST] toolsList length: ${toolsList.length}`);
      const tools = buildToolListEntries(toolsList, resolveToolMeta);
      logger.debug(`[TOOLS LIST] Returning ${tools.length} tools`);
      return { tools };
    });

    registerPromptHandlers(server, offeredPrompts);

    // Call tool handler -> proxy to mcp.executeTool or to actualToolsManager
    // Note: sessionId is available via requestContext.getStore() for tools that need it
    registerToolCallHandler(server, async (request) => {
      // #769: the envelope check and the error model (isError result vs -32602) are shared with
      // stdio in tool-output.ts, so the two transports cannot drift.
      const { name, args } = parseToolCallEnvelope(request?.params);
      // Tool name only: arguments are budget data and never reach the logs (#556).
      logger.debug(`[TOOL CALL] ${name}`);
      // There is deliberately no second dispatch path here (#483): actualToolsManager has
      // no `invoke`, and every call must go through callTool, which refuses unpublished tools.
      // #642: shared framing; the verdict reaches here so structuredContent is not dropped. A
      // connection without an executor is a wiring fault and stays a protocol error (-32603).
      // #438 / #452 parity: a branded init failure gets the same fixed sentence stdio returns, so
      // an upstream host and port never reach the model. The warn is structured and content-free.
      return executeToolCall(mcp, name, args, {
        onInitFailure: (cause) => {
          logger.warn('[HTTP] tool call failed while establishing the Actual connection', { tool: name, cause });
        },
      });
    });

    return { server };
  }

  // Middleware to inject Accept header for LobeChat compatibility
  // Must be before the route handler
  app.use(httpPath, (req: Request, _res: Response, next: () => void) => {
    const accept = req.get('Accept');
    logger.debug(`[ACCEPT HEADER MIDDLEWARE] Original: ${accept || 'undefined'}`);
    // Fix Accept header if it's missing, */* , or doesn't include BOTH required types
    const needsFix = !accept || 
                     accept === '*/*' || 
                     !accept.includes('application/json') || 
                     !accept.includes('text/event-stream');
    if (needsFix) {
      logger.debug('[ACCEPT HEADER MIDDLEWARE] Modifying Accept header for MCP SDK compatibility');
      // Use setHeader to properly modify the request headers
      req.headers.accept = 'application/json, text/event-stream';
      // Also try modifying the raw headers object
      if (req.rawHeaders) {
        const acceptIndex = req.rawHeaders.findIndex((h: string) => h.toLowerCase() === 'accept');
        if (acceptIndex >= 0 && acceptIndex + 1 < req.rawHeaders.length) {
          req.rawHeaders[acceptIndex + 1] = 'application/json, text/event-stream';
        }
      }
    }
    next();
  });

  // Unified POST handler. Create new server/transport only on initialize (no session id).
  app.post(httpPath, async (req: Request, res: Response) => {
    // Authenticate the request
    if (!authenticateRequest(req, res)) {
      return;
    }

    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    const payload = (req.body && Object.keys(req.body).length) ? req.body : {};
    const method = payload?.method;

    // Special handling for tools/list without session (LobeChat compatibility)
    // LobeChat sends Accept: */* or Accept: application/json which the MCP SDK rejects
    // Handle this case directly without going through the transport
    if (!sessionId && method === 'tools/list') {
      logger.debug('[LOBECHAT COMPAT] Handling tools/list without session directly');
      const tools = buildToolListEntries(toolsList, resolveToolMeta);
      
      res.json({
        jsonrpc: '2.0',
        id: payload?.id ?? null,
        result: { tools }
      });
      return;
    }

    try {
      if (!sessionId) {
        // Allow initialize or tools/list without session id (LobeChat compatibility)
        // For tools/list, we'll auto-create a session
        if (method !== 'initialize' && method !== 'tools/list') {
          res.status(400).json({
            jsonrpc: '2.0',
            id: payload?.id ?? null,
            error: { code: -32000, message: 'Missing session id; only initialize or tools/list allowed without session' },
          });
          return;
        }

        // Check if we can accept a new session (concurrent limit). #581: the session id is chosen
        // HERE and its slot reserved synchronously under it, before anything awaits. Checking a
        // count and reserving later (at login) admitted every initialize that arrived while
        // earlier ones were still logging in.
        // #577: the per-principal cap is checked in the same synchronous call, after the global one.
        const sid = randomUUID();
        const admission = admitSession(sid, capPrincipal(req));
        if (!admission.admitted && admission.scope === 'principal') {
          const timeoutMinutes = getConnectionState().idleTimeoutMinutes || 2;
          // Only the caller's own cap and count: nothing here is derived from another principal,
          // and the log line carries no principal and no session id.
          logger.warn('[SESSION] Rejecting new session: per-principal cap reached', { cap: admission.cap, count: admission.count });
          res.status(503).json({
            jsonrpc: '2.0',
            id: payload?.id ?? null,
            error: {
              code: -32000,
              message: `Max sessions per principal (${admission.cap}) reached. Yours: ${admission.count}. Please close one of your sessions or wait for idle sessions to time out (${timeoutMinutes} minutes).`,
              data: {
                maxSessionsPerPrincipal: admission.cap,
                yourSessions: admission.count,
                idleTimeoutMinutes: timeoutMinutes,
              },
            },
          });
          return;
        }
        if (!admission.admitted) {
          const state = getConnectionState();
          const stats = state.connectionPool;
          const timeoutMinutes = state.idleTimeoutMinutes || 2;
          const errorMsg = `Max concurrent sessions (${stats?.maxConcurrent}) reached. Active: ${stats?.activeSessions}. Please close existing sessions or wait for idle sessions to timeout (${timeoutMinutes} minutes).`;
          logger.warn(`[SESSION] Rejecting new session: ${errorMsg}`);
          res.status(503).json({
            jsonrpc: '2.0',
            id: payload?.id ?? null,
            error: { 
              code: -32000, 
              message: errorMsg,
              data: {
                maxConcurrent: stats?.maxConcurrent,
                activeSessions: stats?.activeSessions,
                pendingReservations: stats?.pendingReservations,
                availableSlots: Math.max(0, (stats?.maxConcurrent ?? 0) - (stats?.activeSessions ?? 0) - (stats?.pendingReservations ?? 0)),
                idleTimeoutMinutes: timeoutMinutes
              }
            },
          });
          return;
        }

        // #581: ONE try/finally from the reservation to the answer. The SDK answers 406 (Accept),
        // 400 (bad JSON), an invalid JSON-RPC body and an already-initialized transport WITHOUT
        // calling onsessioninitialized, and `server.connect` can throw; none of those reach the
        // pool, and neither the idle sweep nor the #530 orphan sweep can see a slot that has no
        // entry and no registration. This finally is the only thing that can give it back. The
        // SDK awaits onsessioninitialized inside handleRequest, so here the session either
        // registered (its reservation was handed over to the pool entry) or never will.
        try {
          logger.debug('[SESSION] Creating new MCP server + transport for initialize');
          const { server } = createServerInstance();

          // Create a promise to track session initialization completion
          let resolveInit: (() => void) | undefined;
          let rejectInit: ((err: unknown) => void) | undefined;
          const initPromise = new Promise<void>((resolve, reject) => {
            resolveInit = resolve;
            rejectInit = reject;
          });
          // Always-on safety net: if no concurrent code path is awaiting initPromise
          // when rejectInit fires (e.g. session init fails before any tools/call
          // arrives), the rejection would otherwise hit process.on('unhandledRejection')
          // and exit the server. The original error is already logged inside the
          // onsessioninitialized catch block below: we deliberately do NOT re-log here
          // to avoid duplicate noise and any risk of leaking credentials.
          initPromise.catch(() => {});

          // The session belongs to the principal that initialized it. Resolved here,
          // from this request, so the owner can never come from a later request.
          const sessionOwner = resolvePrincipal(req);
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => sid,
            enableJsonResponse: true,
            // #563: the SDK awaits this on a valid DELETE, BEFORE it answers 200, so the pool
            // slot is free by the time the client hears the session ended. It waits for the api
            // mutex (#392), so another session's call in flight finishes first. Without evict:
            // the DELETE route tears the session down itself after the 200.
            onsessionclosed: async (sid: string) => {
              if (isConnectionPoolEnabled()) await connectionPool.shutdownConnection(sid);
            },
            onsessioninitialized: async (sid: string) => {
              logger.debug(`Session initialized: ${sid}`);
              // Store the promise before starting initialization
              sessionInitPromises.set(sid, initPromise);
              // Initialize connection pool for this session
              try {
                // #571: open on the session's own budget (a restored #189 preference may live on
                // another server), not on the default one.
                const budget = initialBudgetForSession(sid);
                const discovery = requestContext.getStore()?.discoveredBudgets !== undefined && config.AUTH_BUDGET_DISCOVERY;
                const selectable = budget && (!discovery || isSelectableBudget(budget));
                let opened = false;
                if (selectable) {
                  try {
                    await connectToActualForSession(sid, {
                      serverUrl: budget.serverUrl,
                      password: budget.password || '',
                      syncId: budget.syncId,
                      encryptionPassword: budget.encryptionPassword,
                    });
                    opened = true;
                  } catch (err) {
                    if (!discovery || isConfiguredBudget(budget)) throw err;
                    logger.warn('[SESSION] Could not open the discovered starting budget', {
                      syncId: budget.syncId, errorClass: err instanceof Error ? err.name : 'Unknown',
                    });
                    if (!admitSession(sid, capPrincipal(req)).admitted) throw err;
                  }
                }
                recordSessionOwner(sid, sessionOwner);
                transports.set(sid, transport);
                if (discovery && opened && budget) {
                  pinSessionBudget(sid, budget);
                  // Audit record of an automatic start: the Sync ID and where the choice came from,
                  // never the file name (a discovered file is named by its owner).
                  logger.info('[SESSION] Starting budget selected', {
                    syncId: budget.syncId, source: isConfiguredBudget(budget) ? 'configured' : 'discovered',
                  });
                }
                // #530: let the pool time this session even after its entry is recycled.
                // Pooling off (USE_CONNECTION_POOL=false) has no sweep, so nothing to register.
                if (isConnectionPoolEnabled()) connectionPool.registerSession(sid);
                logger.info(`[SESSION] Actual connection initialized for session: ${sid}`);
                resolveInit?.();
              } catch (err) {
                logger.error(`[SESSION] Failed to initialize Actual for session ${sid}:`, err);
                // Don't add failed sessions to transports map - they won't be usable anyway
                // This prevents accumulation of dead sessions
                // #438: remember WHY. The transport is still deliberately not registered,
                // so the dead-session protection above is unchanged; without this the
                // cause is known here and discarded, and the client's next request gets
                // a bare "Session not found" that says nothing about a schema mismatch,
                // a bad password or an unreachable server.
                rememberInitFailure(sid, err, sessionOwner);
                rejectInit?.(err);
              } finally {
                // Clean up the promise after a short delay to allow pending requests to complete
                setTimeout(() => sessionInitPromises.delete(sid), 1000);
              }
            },
          });

          // connect transport then handle request (matching working example)
          await server.connect(transport);
          try {
            // Run in AsyncLocalStorage context so tools can access sessionId
            // and the adapter can enforce per-request budget ACL (#156).
            const requestId = resolveRequestId(req.get('x-correlation-id'));
            await requestContext.run({ sessionId: undefined, requestId, ...requestBudgetAccess(req), principal: resolvePrincipal(req) }, async () => {
              await transport.handleRequest(req, res, req.body);
            });
          } catch (err: unknown) {
            logger.error('Transport.handleRequest failed during initialize: %o', err);
            const e = err as Error | { stack?: unknown } | undefined;
            if (e && typeof e.stack === 'string') logger.error(e.stack);
            throw err;
          }
          return;
        } finally {
          if (!transports.has(sid)) releaseAdmission(sid);
        }
      }

      // sessionId present -> reuse. Transport presence is the liveness signal:
      // the pool's eviction listener (#167) removes the transport the moment a
      // session is genuinely evicted (idle sweep or explicit close), so a
      // missing transport means "expired" and a present one means "serve it".
      //
      // We deliberately do NOT additionally gate on connectionPool.isLive() here.
      // A pool entry can be absent while the MCP session is still perfectly
      // usable: after a transient infra error the adapter drops the pool entry
      // (without evicting the transport) so the next call re-establishes it via
      // the legacy fallback. Rejecting those requests as "expired" would force a
      // needless client re-initialize on every transient blip, re-introducing
      // the session churn this server works to avoid.
      let transport = transports.get(sessionId);
      if (!transport) {
        // Check if session is currently being initialized
        const initPromise = sessionInitPromises.get(sessionId);
        if (initPromise) {
          logger.debug(`[SESSION] Waiting for session ${sessionId} initialization to complete...`);
          try {
            // Wait for initialization to complete
            await initPromise;
            transport = transports.get(sessionId);
            if (transport) {
              logger.debug(`[SESSION] Session ${sessionId} initialization complete, proceeding with request`);
            }
          } catch (err) {
            logger.error(`[SESSION] Session ${sessionId} initialization failed:`, err);
            // Fall through to session not found handling
          }
        }
        
        if (!transport) {
          // Session doesn't exist (expired, server restarted, or invalid)
          // For tools/list, return tools for LobeChat discovery (they cache session IDs)
          // This allows LobeChat's backend to discover available tools even with expired sessions
          // #438: ONE lookup, at the top of this block and BEFORE the shim, so
          // there is a single read per request under peek semantics and a fourth
          // caller cannot reintroduce the mask. Wrapped in its own try/catch: a
          // throw here would land on the outer catch below, which returns raw
          // String(err) (that line's sanitisation is #446), and would defeat the
          // enum-only contract through the very hole left open there.
          let knownFailure: { cause: InitFailureCause; sentence: string } | undefined;
          try {
            knownFailure = peekInitFailure(sessionId, resolvePrincipal(req));
          } catch {
            knownFailure = undefined;
          }

          if (knownFailure) {
            // A known init failure BEATS the discovery shim for this session id:
            // answering 200 plus a full tool list to a session whose connection
            // never came up is the same masking in a friendlier costume.
            logger.warn(`[SESSION] Session ${sessionId} failed to initialize (${knownFailure.cause}); reporting the cause (method: ${method})`);
            res.status(404).json({
              jsonrpc: '2.0',
              id: payload?.id ?? null,
              error: {
                code: -32001,
                // The lowercase `re-initialize` token is load bearing, not styling:
                // tests/manual/mcp-client.js:131 matches `includes('re-initialize')`
                // to trigger its session reset, and that branch is checked BEFORE its
                // `timed out` branch. Capitalising it made a failed-init session fall
                // through to the timeout branch, which retries a permanently dead
                // session until MCP_TEST_MAX_RETRIES is exhausted.
                message: `${knownFailure.sentence} Please re-initialize by calling initialize without an mcp-session-id header once the cause is fixed.`,
                // Closed enum only. Nothing derived from the upstream error reaches
                // the wire, which is why no scrubber has to be correct here.
                data: { cause: knownFailure.cause, sessionInitFailed: true },
              },
            });
            return;
          }

          if (method === 'tools/list') {
            logger.debug('[LOBECHAT COMPAT] Handling tools/list with expired/invalid session - returning tools for discovery');
            const tools = buildToolListEntries(toolsList, resolveToolMeta);
            
            res.json({
              jsonrpc: '2.0',
              id: payload?.id ?? null,
              result: { tools }
            });
            return;
          }
        
          // For other methods, reject with the MCP spec signal for a gone
          // session: HTTP 404 + JSON-RPC -32001 "Session not found". This tells a
          // spec-compliant client to start a new session (re-initialize without an
          // mcp-session-id header) instead of treating it as a generic error.
          // Previously this returned a non-spec 400 / -32000 (#188).
          logger.warn(`[SESSION] Session ${sessionId} not found (method: ${method}). Client must re-initialize.`);
          res.status(404).json({
            jsonrpc: '2.0',
            id: payload?.id ?? null,
            error: {
              code: -32001,
              message: 'Session not found. Please re-initialize by calling initialize without mcp-session-id header.'
            },
          });
          return;
        }
      }
      
      // A session is usable only by the principal that created it. Another
      // principal gets exactly the "Session not found" answer an unknown id gets,
      // so the response does not confirm that the id exists. That includes the
      // tools/list discovery fallback above: answering it with a 404 here while
      // an unknown id gets the tool list would itself confirm the id is live.
      if (!sessionOwnerMatches(sessionId, resolvePrincipal(req))) {
        logger.warn(`[SESSION] Refused a request for session ${sessionId} from a principal that does not own it (method: ${method})`);
        if (method === 'tools/list') {
          res.json({
            jsonrpc: '2.0',
            id: payload?.id ?? null,
            result: { tools: buildToolListEntries(toolsList, resolveToolMeta) },
          });
          return;
        }
        res.status(404).json({
          jsonrpc: '2.0',
          id: payload?.id ?? null,
          error: {
            code: -32001,
            message: 'Session not found. Please re-initialize by calling initialize without mcp-session-id header.'
          },
        });
        return;
      }

      // Refresh the pool's idle clock for this session (single source of truth, #167) and
      // count the request in flight (#530): the orphan sweep must not reap a session whose
      // own request is still running. The END marker is the response's completion, not a
      // finally block: with enableJsonResponse `handleRequest` can resolve before the body
      // is written. `stream.finished` rather than `res.once('close')`: a client that gave
      // up during the init wait above has ALREADY closed the response, its `close` event
      // fired before this line ran, and a listener attached now would never run, leaving
      // the count at one for good (review round 2). `finished` calls back for an
      // already-closed response too, and once, whether the response completed, errored
      // or the client went away.
      connectionPool.beginRequest(sessionId);
      finished(res, () => connectionPool.endRequest(sessionId));

      // Run in AsyncLocalStorage context so tools and the adapter can access
      // sessionId (pool branch, #134) and allowedBudgets (ACL enforcement, #156).
      const requestId = resolveRequestId(req.get('x-correlation-id'));
      await requestContext.run({ sessionId, requestId, ...requestBudgetAccess(req), principal: resolvePrincipal(req) }, async () => {
        await transport.handleRequest(req, res, req.body);
      });
    } catch (err: unknown) {
      logger.error('POST handler error: %o', err);
      const e2 = err as Error | { stack?: unknown } | undefined;
      if (e2 && typeof e2.stack === 'string') logger.error(e2.stack);
      if (!res.headersSent) {
        // #446: the client gets a STABLE message plus a correlation id, never the
        // raw error. `String(err)` here could carry a stack, raw SQL from
        // SyncError.meta.query, an EACCES path with the OS username, or the
        // configured upstream URL. The detail is already logged above with the
        // request id stamped by requestContext (#221), so an operator joins the two
        // by that id instead of reading it off the wire.
        //
        // The id is best effort: this catch can fire OUTSIDE requestContext.run
        // (an error thrown while establishing the context), in which case there is
        // nothing to correlate and the field is omitted rather than invented.
        const requestId = requestContext.getStore()?.requestId;
        logger.error(`[HTTP] Unhandled POST error${requestId ? ` (requestId=${requestId})` : ''}`);
        res.status(500).json({
          jsonrpc: '2.0',
          id: payload?.id ?? null,
          error: {
            code: -32603,
            message: 'Internal error. The server logged the cause; quote the requestId when reporting it.',
            ...(requestId ? { data: { requestId } } : {}),
          },
        });
      }
    }
  });

  // GET for SSE connect (reuse transport)
  app.get(httpPath, async (req: Request, res: Response) => {
    // #447: the SAME gate the POST route uses. Until now this route never called
    // it outside the OIDC branch, so in the default static-bearer posture a GET on
    // the MCP path was unauthenticated while a POST on the identical path was not.
    // That inconsistency is what forced #438 to withhold the session-init cause
    // here: the cause sentences are configuration hints, and putting them on an
    // unauthenticated route would widen what a caller without a token can learn.
    // authenticateRequest writes its own 401 and returns false, so this is the
    // whole change.
    if (!authenticateRequest(req, res)) {
      return;
    }
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId) {
      res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'No session id' }, id: null });
      return;
    }
    // Same ownership rule as the POST route. A refusal reads like an unknown
    // session. The `transports.has` guard is load bearing: a session whose init
    // FAILED never had an owner recorded, and under OIDC or a static bearer every
    // caller has a principal, so without it that session would be refused here
    // instead of reaching the #438 cause report below. That report is owner-bound
    // on its own since #550 (the peek takes the principal).
    if (transports.has(sessionId) && !sessionOwnerMatches(sessionId, resolvePrincipal(req))) {
      logger.warn(`[SESSION] Refused a GET for session ${sessionId} from a principal that does not own it`);
      res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Transport not ready' }, id: null });
      return;
    }
    const transport = transports.get(sessionId);
    if (!transport) {
      // #438: same cause, this route's own status and code. The classifier owns no
      // status: each caller maps the classification onto the shape it already
      // returns. try/catch is load bearing here because this route has NONE and the
      // file registers no error-handling middleware, so under Express 5 an async
      // throw reaches the default final handler, which puts err.stack in the body
      // whenever NODE_ENV is not production (unset for a bare node run, and
      // `development` in docker-compose).
      // #438 + #447: the cause IS reported here now. It was withheld while this
      // route was unauthenticated in the default static-bearer posture, because
      // the cause sentences are configuration hints. #447 gated the route with the
      // same authenticateRequest the POST route uses, so the reason for withholding
      // is gone. Same closed enum, same fixed sentences, this route's own status
      // and code. try/catch is still load bearing: this route has no error handling
      // of its own and the file registers no error middleware, so under Express 5 a
      // throw reaches the default final handler, which emits err.stack whenever
      // NODE_ENV is not production.
      let knownFailure: { cause: InitFailureCause; sentence: string } | undefined;
      try {
        knownFailure = peekInitFailure(sessionId, resolvePrincipal(req));
      } catch {
        knownFailure = undefined;
      }
      if (knownFailure) {
        logger.warn(`[SESSION] GET on session ${sessionId} whose init failed (${knownFailure.cause}); reporting the cause`);
      }
      res.status(400).json({
        jsonrpc: '2.0',
        error: knownFailure
          ? { code: -32000, message: knownFailure.sentence, data: { cause: knownFailure.cause, sessionInitFailed: true } }
          : { code: -32000, message: 'Transport not ready' },
        id: null,
      });
      return;
    }
    // #529: the idle clock is refreshed only for a session this route will serve,
    // after the ownership check and the transport lookup, in the same order as
    // POST. Touching before the lookup let a request that was about to be
    // answered "Transport not ready" (a pool entry whose transport is gone, or
    // one still initializing) keep that session alive.
    connectionPool.touch(sessionId); // Refresh the pool's idle clock (#167)
    await transport.handleRequest(req, res);
  });

  // #563: DELETE ends the session (MCP spec 2025-11-25, Session Management rule 5).
  // Same gate, missing-id answer and ownership rule as POST; the SDK then validates
  // MCP-Protocol-Version, runs onsessionclosed (which frees the pool slot, see the
  // transport options), answers 200 and closes its transport. Only after a 200 do we
  // tear the session down ourselves: a 400 for an unsupported version leaves the
  // session open, as the SDK does. teardownSession is called directly rather than
  // through the pool's eviction listener because the listener never fires with the
  // pool disabled or with the entry already dropped (#530), which would leave the
  // transport, owner and budget selection behind. The pool entry is shut down
  // WITHOUT evict so the teardown runs once, logged as `closed`.
  const sessionNotFound = { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found. Please re-initialize by calling initialize without mcp-session-id header.' } };
  app.delete(httpPath, async (req: Request, res: Response) => {
    if (!authenticateRequest(req, res)) {
      return;
    }
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId) {
      res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Bad Request: Mcp-Session-Id header is required' } });
      return;
    }
    try {
      let transport = transports.get(sessionId);
      const initPromise = transport ? undefined : sessionInitPromises.get(sessionId);
      if (initPromise) {
        // A failed init is answered like an unknown id; its #438 record is peek-only and stays.
        await initPromise.catch(() => undefined);
        transport = transports.get(sessionId);
      }
      // A non-owner gets the unknown-id answer byte for byte (#529), so the reply never
      // confirms that the id exists.
      if (!transport || !sessionOwnerMatches(sessionId, resolvePrincipal(req))) {
        if (transport) logger.warn(`[SESSION] Refused a DELETE for session ${sessionId} from a principal that does not own it`);
        res.status(404).json(sessionNotFound);
        return;
      }
      const requestId = resolveRequestId(req.get('x-correlation-id'));
      await requestContext.run({ sessionId, requestId, ...requestBudgetAccess(req), principal: resolvePrincipal(req) }, async () => {
        await transport.handleRequest(req, res);
      });
      if (res.statusCode !== 200) return;
      teardownSession(sessionId, 'closed');
    } catch (err: unknown) {
      logger.error(`[SESSION] DELETE for session ${sessionId} failed`, errorLogFields(err));
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error. The server logged the cause.' } });
      }
    }
  });

  // #563: every other method on the MCP path gets a JSON-RPC 405 with the Allow header
  // RFC 9110 15.5.6 requires, instead of Express's HTML 404. HEAD is served by the GET
  // route; OPTIONS answers 204 with the same Allow list.
  app.all(httpPath, (req: Request, res: Response) => {
    res.setHeader('Allow', 'GET, POST, DELETE');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed.' } });
  });

  // Quick GET server-info probe used by our test harness (testMcpClient.ts, the
  // Playwright E2E) to check the server is up and advertises tools before the full
  // JSON-RPC handshake. #286: this used to live on /.well-known/oauth-protected-resource
  // wrapped in a {jsonrpc,result} envelope, which squatted the RFC 9728 reserved OAuth
  // path with non-metadata (a strict OAuth client probing it got garbage). It now lives
  // on the non-reserved /mcp-info as a BARE object. The reserved OAuth path is therefore
  // unregistered in non-OIDC mode (it correctly 404s: a static-bearer server has no
  // authorization server to advertise), and in OIDC mode mcpAuth.protectedResourceMetadataRouter()
  // (registered above) still serves the compliant RFC 9728 document.
  const serverIp = process.env.MCP_BRIDGE_PUBLIC_HOST || getLocalIp();
  const publicHostConfigured = !!process.env.MCP_BRIDGE_PUBLIC_HOST?.trim();
  const mcpInfo = (req: Request) => ({
    description: serverDescription || "Actual MCP server",
    instructions,
    capabilities: capabilities && Object.keys(capabilities).length ? capabilities : { tools: toolsList.reduce((a: Record<string, object>, n: string) => ({ ...a, [n]: {} }), {}) },
    tools: toolsList,
    // #777: the address the caller used, from a validated Host header; undefined (key dropped)
    // when it is missing or invalid. MCP_BRIDGE_PUBLIC_HOST, when set, keeps the old value.
    advertisedUrl: advertisedUrlFor({
      publicHostConfigured,
      startupUrl: advertisedUrl,
      hostHeader: req.headers.host,
      fallbackScheme: scheme,
      httpPath,
      configuredFallbackUrl: `${scheme}://${serverIp}:${port}${httpPath}`,
    }),
  });
  const mcpInfoRoute = (req: Request, res: Response) => { res.set('Vary', 'Host'); res.json(mcpInfo(req)); };
  app.get('/mcp-info', mcpInfoRoute);
  app.get('/mcp-info/http', mcpInfoRoute);

  // /health is unauthenticated, so it reports counts only. Session ids are bearer
  // material for the transport and must never appear here; getConnectionState
  // returns the pool's aggregate figures without the per-session list.
  app.get('/health', async (_req, res) => {
    const state = getConnectionState();
    const poolStats = state.connectionPool || null;
    const reason = config.ACTUAL_BUDGET_SYNC_ID ? undefined : await probeActualLogin();
    const initialized = config.ACTUAL_BUDGET_SYNC_ID ? state.initialized : !reason;
    res.status(reason ? 503 : 200).json({
      ...state,
      initializationError: config.ACTUAL_BUDGET_SYNC_ID ? state.initializationError : null,
      initialized,
      status: initialized ? 'ok' : 'not-initialized',
      ...(reason && { reason }),
      transport: 'streamable-http', 
      activeSessions: transports.size,
      connectionPool: poolStats
    });
  });

  app.get('/metrics', async (_req, res) => {
    const txt = await observability.getMetricsText();
    if (!txt) {
      res.status(204).end();
      return;
    }
    // #543: the charset is spelled out because res.send appends it, and express 5.3.0
    // appends it AFTER version=0.0.4 where 5.2.1 put it before. Stated in full, the header
    // is passed through unchanged on both, so scrapers see the same value.
    res.setHeader('Content-Type', 'text/plain; charset=utf-8; version=0.0.4');
    res.send(txt);
  });

  // #543: the FINAL layer, mounted globally (express.json above is global). Without it an
  // error reaches Express's default handler, which from express 5.3.0 logs the whole error
  // object, raw request body included, and under NODE_ENV=development renders the stack.
  // Keep this the last app.use: anything registered after it is never reached on error.
  app.use(createHttpErrorHandler({ mcpPath: httpPath }));

  // config validation (#169) guarantees both paths are set when HTTPS is on, so
  // the non-null assertions are safe. Wrap the reads so a missing/unreadable
  // file fails with an actionable message naming the env vars and paths instead
  // of an opaque ENOENT from readFileSync.
  let tlsOptions: { cert: Buffer; key: Buffer } | undefined;
  if (config.MCP_ENABLE_HTTPS) {
    try {
      tlsOptions = {
        cert: fs.readFileSync(config.MCP_HTTPS_CERT!),
        key: fs.readFileSync(config.MCP_HTTPS_KEY!),
      };
    } catch (err) {
      const cause = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Failed to read HTTPS cert/key (MCP_ENABLE_HTTPS=true). ` +
        `MCP_HTTPS_CERT=${config.MCP_HTTPS_CERT}, MCP_HTTPS_KEY=${config.MCP_HTTPS_KEY}. Cause: ${cause}`,
      );
    }
  }

  const listener = (tlsOptions ? https.createServer(tlsOptions, app) : app).listen(port, bindHost, (err?: Error) => {
    // #623: Express 5's app.listen also registers this callback as the server's 'error'
    // handler, so a taken port (EADDRINUSE) lands HERE with the error. Without this rethrow it
    // logged "listening", emitted sys_startup, and the process drained out with exit 0. The
    // rethrow reaches the uncaughtException handler (sys_crash, exit 1), the same path the
    // https.createServer branch takes, which has no error listener at all.
    if (err) throw err;
    const advertised = advertisedUrl || `${scheme}://${serverIp}:${port}${httpPath}`;
    // #239: when bound to a specific (non all-interfaces) host the server is NOT on
    // loopback, so point the health hint at the actual bind host instead of localhost.
    const healthHost = (!bindHost || bindHost === '0.0.0.0' || bindHost === '::') ? 'localhost' : bindHost;
    const health = `${scheme}://${healthHost}:${port}/health`;
    // #625: one structured record through the module logger instead of three console.info lines.
    httpLog.info(`MCP Streamable HTTP Server listening on ${port}; MCP endpoint: ${advertised} (health: ${health})`, { port, endpoint: advertised, health });
    if (config.AUTH_PROVIDER === 'oidc') {
      logger.info(`🔒 OIDC authentication enabled (JWT Bearer token required; issuer: ${logSafeOrigin(config.OIDC_ISSUER ?? '')})`);
      // #345: name the userNames the ACL can match, once, at boot. Deliberately
      // fire-and-forget INSIDE the listen callback: the server is already
      // accepting connections, so a slow or unreachable Actual delays nothing,
      // and runAclPreflight never rejects (it warns and returns).
      if (config.AUTH_BUDGET_ACL_SOURCE === 'actual') {
        void runAclPreflight();
      }
    } else if (bearerEntries.length > 0) {
      // #572: principal names and budget COUNTS only; budget names are personal data.
      const principals = staticPrincipals.map((e) => `${e.principal} (${e.allowedBudgets!.length} budget(s))`).join(', ');
      logger.info(
        `🔒 HTTP authentication enabled (Bearer token required)` +
          (principals ? `; static principals: ${principals}` : '') +
          (config.MCP_SSE_AUTHORIZATION ? `; MCP_SSE_AUTHORIZATION also accepted (unrestricted)` : ''),
      );
    } else {
      logger.warn(`⚠️  HTTP authentication disabled (no MCP_SSE_AUTHORIZATION, MCP_STATIC_TOKENS or OIDC configured)`);
    }
    // #623: keepAliveTimeout is assigned below, synchronously after listen() returns, so it is
    // already set when this callback fires. A throw from the record must never take down a
    // server that is already accepting connections.
    if (onListening) {
      try {
        onListening({ port, scheme, keepAliveMs: listener.keepAliveTimeout });
      } catch (err) {
        logger.warn('sys_startup record failed', { error: err instanceof Error ? err.name : 'unknown' });
      }
    }
  });

  // Configure keep-alive to maintain persistent connections
  // #623: the value is reported in the sys_startup record (limits.keepAliveMs), not its own line.
  listener.keepAliveTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS; // slightly higher than typical client timeout
  listener.headersTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS + 1000; // must be higher than keepAliveTimeout

  // Cleanup on server shutdown
  const cleanup = async () => {
    logger.info('[SERVER] Shutting down, cleaning up sessions...');
    // Snapshot the keys: shutdownActualForSession evicts, and the eviction
    // listener deletes from `transports`, so iterating the live map would
    // mutate it mid-iteration.
    for (const sessionId of [...transports.keys()]) {
      await shutdownActualForSession(sessionId);
      // A session without a pool entry has no eviction callback to finish its teardown.
      if (transports.has(sessionId)) teardownSession(sessionId, 'closed');
    }
    sessionInitPromises.clear();
    sessionInitFailures.clear(); // #438
    // Also shut down the shared/pooled connections
    await shutdownActual();
  };

  // #632: see src/server/shutdown.ts for the order and why. `cleanup` itself stays exit-free for
  // in-process callers; only the signal path exits.
  const shutdown = (signal: NodeJS.Signals) => { void shutdownHandler.shutdown(signal); };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return { app, listener, cleanup };
}
