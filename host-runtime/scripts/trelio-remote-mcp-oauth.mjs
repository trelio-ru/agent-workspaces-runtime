/**
 * OAuth 2.1 authorization-code flow for Remote MCP over Streamable HTTP.
 *
 * Registration, metadata and token traffic use pinned public DNS and TLS.
 * Third-party MCP resources can name a separate issuer in their protected
 * resource metadata. Native Trelio OAuth keeps its fixed issuer.
 */
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { getDesktopOAuthProfile } from "./trelio-component-versions.mjs";
import { isTransientConnectionCode, isTransientGatewayStatus,
  withSafeTransportRetries, withTrelioCallBudget } from "./trelio-hook-private-session.mjs";
import { openBrowser, browserOpenDiagnostics, renderLocalFormMessage, LOCAL_FORM_CSP } from "./trelio-workspace.mjs";

const MAX_OAUTH_RESPONSE_BYTES = 256 * 1024;
// One HTTP request covers DNS, connection and response. Only metadata
// GETs may use up to three of these attempts with the existing backoff.
// The caller's earlier cancellation or deadline always takes precedence.
const OAUTH_TIMEOUT_MS = 30_000;
const OAUTH_METADATA_BUDGET_MS = 3 * OAUTH_TIMEOUT_MS + 5_000;
export const OAUTH_CALLBACK_TIMEOUT_MS = 10 * 60 * 1_000;
// Identify the Node HTTP client as Node, just as Node's own fetch does.
// Static-client providers can require a User-Agent on their public OAuth
// routes. Keep the pinned https transport, including its DNS and redirect checks.
export const REMOTE_MCP_NODE_USER_AGENT = "node";

// This public HTTPS URL is the OAuth client_id. The authorization server
// fetches the JSON from it, so it must match the published document exactly
// and stay stable across host releases and refreshes.
export const REMOTE_MCP_CLIENT_METADATA_ID =
  "https://cdn.jsdelivr.net/gh/trelio-ru/agent-workspaces-runtime@main/docs/remote-mcp-client-metadata.json";

// The native connection and the OAuth engine share this inventory so a client
// cannot reach the browser with a profile the engine does not recognize.
export const TRELIO_NATIVE_OAUTH_CLIENT_IDS = Object.freeze({
  codex: "trelio_agent_workspaces_v1",
  "kimi-work": "trelio_kimi_work_agent_workspaces_v1",
  "mimo-desktop": "trelio_mimo_desktop_agent_workspaces_v1",
  "minimax-code": "trelio_minimax_code_agent_workspaces_v1",
  // OpenCode first shipped on Fippo. It has no legacy issuer or client ID.
  "opencode-desktop": "fippo_opencode_desktop_agent_workspaces_v1",
  cursor: getDesktopOAuthProfile("cursor").id,
  antigravity: getDesktopOAuthProfile("antigravity").id,
  multitool: "trelio_multitool_agent_workspaces_v1",
});
// A fresh native installation uses an independent public registration.
// Only reviewed native IDs get a second spelling. Dynamic registrations and
// third-party Remote MCP providers always keep the exact supplied client.
export const fippoClientId = original => original.replace(/^trelio_/u, "fippo_");
const nativeClientIds = Object.values(TRELIO_NATIVE_OAUTH_CLIENT_IDS);
const legacyClients = new Set(nativeClientIds.filter(id => id.startsWith("trelio_")));
const fippoClients = new Set(nativeClientIds.map(fippoClientId));
export const TRELIO_LEGACY_MCP_RESOURCE = "https://trelio.ru/mcp";
export const FIPPO_MCP_RESOURCE = "https://fippo.to/mcp";
export const FIPPO_MCP_METADATA_URL = "https://fippo.to/.well-known/oauth-protected-resource/mcp";

export class RemoteMcpOAuthError extends Error {
  constructor(code, message, diagnostics, oauthStage) {
    super(message);
    this.code = code;
    // Only the opener's closed structural projection is accepted here. Never
    // attach the original process Error, callback URL, code or token response.
    if (diagnostics) this.browser = diagnostics;
    if (oauthStage) this.oauthStage = oauthStage;
  }
}

const fail = (code, message) => new RemoteMcpOAuthError(code, message);
// Keep retry evidence local to this transport. A typed HTTP/connection error
// keeps its old public code and cannot turn a TLS or authorization refusal
// into a retry based on its text.
const transientOAuthResponses = new WeakSet();
const OAUTH_TIMEOUT_MESSAGES = Object.freeze({
  metadata: "Не удалось вовремя получить настройки входа. Страница входа ещё не открывалась.",
  client_registration: "Сервер авторизации не подтвердил подготовку входа вовремя. Страница входа ещё не открывалась.",
  browser_confirmation: "За 10 минут подтверждение входа не поступило.",
  token_exchange: "Подтверждение из браузера получено. Сервер авторизации не ответил вовремя при завершении входа.",
});

// Keep the existing timeout code for clients that already handle it. Only a
// host-owned OAuth boundary knows whether the browser confirmation arrived.
// In particular, a lost token response cannot authorize replay of its code.
export const withOAuthTimeoutStage = async (stage, run) => {
  try { return await run(); }
  catch (error) {
    if (!(error instanceof RemoteMcpOAuthError) || error.code !== "REMOTE_MCP_OAUTH_TIMEOUT") throw error;
    throw new RemoteMcpOAuthError(error.code, OAUTH_TIMEOUT_MESSAGES[stage], error.browser, stage);
  }
};
const baseOrigin = (endpoint) => new URL(endpoint).origin;
const sameOriginUrl = (candidate, origin) => {
  let url;
  try { url = new URL(candidate); } catch { throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth endpoint некорректен."); }
  if (
    url.origin !== origin
    || url.protocol !== "https:"
    || url.username
    || url.password
    || url.hash
  ) {
    throw fail("REMOTE_MCP_OAUTH_ORIGIN_BLOCKED", "OAuth endpoint не совпал с origin сервера авторизации.");
  }
  return url.toString();
};

const readJson = (body) => {
  try {
    const value = JSON.parse(body.toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* A malformed provider response must remain a bounded error. */ }
  throw fail("REMOTE_MCP_OAUTH_RESPONSE_INVALID", "OAuth server вернул некорректный JSON.");
};

export const oauthHttpJson = async (
  url,
  { method = "GET", contentType = null, body = null, authorization = null, signal } = {},
  { resolveEndpoint, identifyNodeClient = false } = {},
) => {
  if (typeof resolveEndpoint !== "function") throw new TypeError("resolveEndpoint is required");
  if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
  const startedAt = Date.now();
  let lookupTimer;
  let lookupAbort;
  let safe;
  try {
    // DNS resolution is inside the same absolute bound as the HTTP request.
    // A late resolver cannot start network I/O after cancellation or timeout.
    safe = await Promise.race([
      resolveEndpoint(url),
      new Promise((_, reject) => {
        lookupTimer = setTimeout(() => reject(fail(
          "REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.",
        )), OAUTH_TIMEOUT_MS);
      }),
      new Promise((_, reject) => {
        lookupAbort = () => reject(fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено."));
        signal?.addEventListener("abort", lookupAbort, { once: true });
      }),
    ]);
  } finally {
    if (lookupTimer) clearTimeout(lookupTimer);
    if (lookupAbort) signal?.removeEventListener("abort", lookupAbort);
  }
  if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
  const remainingMs = OAUTH_TIMEOUT_MS - (Date.now() - startedAt);
  if (remainingMs <= 0) throw fail("REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.");
  const source = body === null ? null : Buffer.from(body, "utf8");
  if (source && source.length > MAX_OAUTH_RESPONSE_BYTES) {
    throw fail("REMOTE_MCP_OAUTH_REQUEST_TOO_LARGE", "OAuth request превысил лимит.");
  }
  const transport = safe.endpoint.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let outgoing;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (error) {
        outgoing?.destroy();
        const failure = error instanceof RemoteMcpOAuthError
          ? error : fail("REMOTE_MCP_OAUTH_NETWORK_ERROR", "OAuth server недоступен.");
        if (isTransientConnectionCode(error.code)) transientOAuthResponses.add(failure);
        reject(failure);
      } else resolve(result);
    };
    const onAbort = () => finish(fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено."));
    const timer = setTimeout(() => finish(fail("REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.")), remainingMs);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    outgoing = transport.request({
      protocol: safe.endpoint.protocol,
      hostname: safe.endpoint.hostname,
      port: safe.endpoint.port || undefined,
      path: `${safe.endpoint.pathname}${safe.endpoint.search}`,
      servername: safe.endpoint.hostname,
      method,
      headers: {
        accept: "application/json",
        ...(identifyNodeClient ? { "user-agent": REMOTE_MCP_NODE_USER_AGENT } : {}),
        ...(contentType ? { "content-type": contentType } : {}),
        ...(source ? { "content-length": String(source.length) } : {}),
        ...(authorization ? { authorization } : {}),
      },
      lookup: (_hostname, options, callback) => {
        if (options?.all) callback(null, [{ address: safe.address, family: safe.family }]);
        else callback(null, safe.address, safe.family);
      },
    }, (incoming) => {
      const statusCode = incoming.statusCode || 0;
      // Redirects are intentionally never followed. A provider metadata or
      // token endpoint cannot move the host to an unreviewed network target.
      if (statusCode >= 300 && statusCode < 400) {
        incoming.resume();
        finish(fail("REMOTE_MCP_OAUTH_REDIRECT_BLOCKED", "OAuth server ответил перенаправлением."));
        return;
      }
      const chunks = [];
      let size = 0;
      incoming.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_OAUTH_RESPONSE_BYTES) {
          incoming.destroy();
          finish(fail("REMOTE_MCP_OAUTH_RESPONSE_TOO_LARGE", "OAuth response превысил лимит."));
        } else chunks.push(chunk);
      });
      incoming.on("error", (error) => finish(error));
      incoming.on("end", () => {
        if (settled) return;
        const responseBody = Buffer.concat(chunks);
        if (statusCode === 404) {
          finish(null, { statusCode, body: null });
          return;
        }
        if (statusCode < 200 || statusCode >= 300) {
          const failure = fail(
            statusCode === 400 || statusCode === 401 || statusCode === 403
              ? "REMOTE_MCP_OAUTH_REJECTED"
              : "REMOTE_MCP_OAUTH_HTTP_ERROR",
            `OAuth server завершил запрос с HTTP ${statusCode}.`,
          );
          if (isTransientGatewayStatus(statusCode)) transientOAuthResponses.add(failure);
          finish(failure);
          return;
        }
        try { finish(null, { statusCode, body: readJson(responseBody) }); }
        catch (error) { finish(error); }
      });
    });
    outgoing.on("error", (error) => finish(error));
    outgoing.end(source);
  });
};

// This entry point sends only the pinned metadata GET. Registration, token
// exchange/refresh and the browser callback continue through their own paths.
export const readRemoteMcpOAuthMetadata = (url, { httpJson = oauthHttpJson, signal, ...transport }) => {
  const timeout = () => fail("REMOTE_MCP_OAUTH_TIMEOUT", "OAuth server не ответил вовремя.");
  return withTrelioCallBudget(budget => withSafeTransportRetries(
    attemptBudget => withTrelioCallBudget(
      attemptSignal => httpJson(url, { signal: attemptSignal }, transport),
      { signal: attemptBudget, timeoutMs: OAUTH_TIMEOUT_MS, timeoutError: timeout },
    ), {
      signal: budget,
      isRetryable: error => (error instanceof RemoteMcpOAuthError && error.code === "REMOTE_MCP_OAUTH_TIMEOUT")
        || transientOAuthResponses.has(error) || (error instanceof Error && isTransientConnectionCode(error.code)),
    },
  ), { signal, timeoutMs: OAUTH_METADATA_BUDGET_MS, timeoutError: timeout });
};

export const isRemoteMcpClientIssuer = (value) => {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
    && (value === url.href || value === url.origin);
};

const authorizationMetadataUrls = (issuer) => {
  let url;
  try { url = new URL(issuer); } catch {
    throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "Некорректный OAuth issuer.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth issuer должен быть HTTPS URL без query и fragment.");
  }
  // RFC 8414 inserts the well-known prefix before a tenant path. OIDC
  // deployments use either that compatibility form or the issuer suffix.
  const tenantPath = url.pathname.replace(/\/$/u, "");
  return [...new Set([
    `${url.origin}/.well-known/oauth-authorization-server${tenantPath}`,
    `${url.origin}/.well-known/openid-configuration${tenantPath}`,
    `${url.origin}${tenantPath}/.well-known/openid-configuration`,
  ])];
};

const isMetadataAccessRefusal = (error) => error instanceof RemoteMcpOAuthError
  && error.code === "REMOTE_MCP_OAUTH_REJECTED";

export const parseRemoteMcpBearerChallenge = (header) => {
  // Commas delimit parameters or challenges only outside quoted values.
  // Keep the first Bearer challenge and project only the fields we use.
  const fields = header?.match(/(?:[^",]|"(?:[^"\\]|\\.)*")+/gu) ?? [];
  const values = {};
  let bearer = false;
  for (const rawField of fields) {
    let field = rawField.trim();
    const challenge = /^([\w-]+)(?:\s+(?!\s*=)(.+))?$/u.exec(field);
    if (challenge) {
      if (bearer) break;
      bearer = challenge[1].toLowerCase() === "bearer";
      field = challenge[2] ?? "";
    }
    if (!bearer) continue;
    // Некоторые серверы разделяют два quoted-параметра пробелом вместо
    // запятой. Разбираем только полную пару внутри того же Bearer. Не режем
    // по пробелам в значении scope и не заимствуем поля другой схемы.
    const pair = /^(resource_metadata|scope|error)\s*=\s*("(?:[^"\\]|\\.)*")[ \t]+((?:scope|resource_metadata|error)\s*=\s*"(?:[^"\\]|\\.)*")$/iu.exec(field);
    const params = pair ? [pair[1] + "=" + pair[2], pair[3]] : [field];
    for (const param of params) {
      const match = /^(resource_metadata|error|scope)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s"]+))$/iu.exec(param);
      if (!match) continue;
      const key = match[1].toLowerCase();
      if (Object.hasOwn(values, key)) return null;
      values[key] = match[2]?.replace(/\\(.)/gu, "$1") ?? match[3];
    }
  }
  return bearer ? values : null;
};

const readIssuerMetadata = async (issuer, readMetadata, { prior, pinnedUrl } = {}) => {
  const candidates = authorizationMetadataUrls(issuer);
  // An existing grant continues using the exact OIDC document that selected
  // its token endpoint. A newly advertised document does not move refresh.
  if (pinnedUrl && !candidates.includes(pinnedUrl)) {
    throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "Ссылка на OAuth-метаданные не совпала с issuer.");
  }
  let firstMissing = prior;
  for (const url of pinnedUrl ? [pinnedUrl] : prior ? candidates.slice(1) : candidates) {
    try {
      const response = await readMetadata(url);
      if (response.statusCode !== 404) return {
        ...response,
        ...(url === candidates[0] ? {} : { oidcMetadataUrl: url }),
      };
      firstMissing ??= response;
    } catch (error) {
      if (!isMetadataAccessRefusal(error)) throw error;
      firstMissing ??= error;
    }
  }
  if (firstMissing instanceof Error) throw firstMissing;
  return firstMissing;
};

const readProtectedResource = async (resource, readMetadata, { previousIssuer, metadataUrl } = {}) => {
  const { origin, pathname } = new URL(resource);
  const root = `${origin}/.well-known/oauth-protected-resource`;
  // A Bearer challenge selects its explicit document. The same pinned public
  // HTTPS resolver checks that URL, and the document must name the exact MCP
  // resource before it can select an issuer. No request contains credentials.
  const urls = metadataUrl ? [metadataUrl] : pathname === "/" ? [root] : [`${root}${pathname}`, root];
  for (const url of urls) {
    let response;
    try { response = await readMetadata(url); } catch (error) {
      if (!isMetadataAccessRefusal(error)) throw error;
      continue;
    }
    if (response.statusCode === 404) continue;
    const metadata = response.body;
    if (metadata?.resource !== resource || !Array.isArray(metadata.authorization_servers)
      || typeof metadata.authorization_servers[0] !== "string") {
      throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth-метаданные не совпали с объявленным MCP-ресурсом.");
    }
    // Keep an existing session on the issuer that issued its token even when
    // the provider advertises more issuers or changes their order.
    if (previousIssuer && !metadata.authorization_servers.includes(previousIssuer)) {
      throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "OAuth issuer изменился. Подключите Remote MCP заново.");
    }
    return { issuer: previousIssuer ?? metadata.authorization_servers[0], url,
      scopes: Array.isArray(metadata.scopes_supported) ? metadata.scopes_supported : [] };
  }
  return null;
};

// В v6 scopes остаются обязательным минимумом. Когда издатель подписал
// optionalScopes, это исчерпывающий список дополнений даже у зеркала.
// Содержимое живого каталога не участвует в fingerprint выпуска.
export const REMOTE_MCP_SERVER_CATALOG_SCHEMA_VERSION = 6;
export const isOAuthServerCatalog = config => config.schemaVersion === REMOTE_MCP_SERVER_CATALOG_SCHEMA_VERSION
  && config.toolPolicy?.mode === "server_catalog" && config.authentication?.type === "oauth2_pkce";
export const usesCatalogOAuthScopes = config => isOAuthServerCatalog(config)
  && config.authentication.optionalScopes === undefined;

export const isRemoteMcpOAuthScope = scope => typeof scope === "string" && /^[A-Za-z0-9._:/-]{1,120}$/u.test(scope);

// Когда issuer и без того известен, поиск прав — необязательный публичный
// GET. Обычный бюджет discovery до 95 с здесь исчерпал бы весь срок doctor.
// Потеря этого GET не должна прерывать вход с базовыми правами или скрывать
// работающие команды. Отмена всей операции по-прежнему имеет приоритет.
export const readCatalogPermissions = async (config, session, readMetadata, signal, probeResourceMetadata) => {
  if (config.authentication.optionalScopes) return { scopes: config.authentication.optionalScopes };
  try {
    return await withTrelioCallBudget(async budget => {
      const read = url => readMetadata(url, budget);
      const options = { previousIssuer: session.issuer, metadataUrl: session.resourceMetadataUrl };
      let document = await readProtectedResource(config.endpoint, read, options);
      if (!document && !options.metadataUrl && probeResourceMetadata) {
        const metadataUrl = await probeResourceMetadata(budget);
        if (metadataUrl) document = await readProtectedResource(config.endpoint, read, { ...options, metadataUrl });
      }
      return document;
    }, { signal, timeoutMs: 3_000 });
  } catch {
    signal?.throwIfAborted();
    return null;
  }
};

// Фильтруем каждое имя отдельно: строка с пробелом не должна превратиться
// в несколько разрешений при формировании параметра scope в браузере.
export const catalogPermissionNames = document =>
  [...new Set(document?.scopes.filter(isRemoteMcpOAuthScope) ?? [])];

// Не читаем список всего сервера авторизации: он может обслуживать несколько
// ресурсов. Только документ данного MCP с прежним issuer подтверждает запрос.
// Сохраняем фактически найденный URL, чтобы вход проверил тот же документ
// повторно, в том числе при обнаружении по стандартному пути без заголовка.
export const resolveCatalogScopeMetadata = async (config, session, missing, metadataUrl, readMetadata) => {
  const url = metadataUrl ?? session.resourceMetadataUrl;
  if (url !== undefined && url !== session.resourceMetadataUrl) {
    sameOriginUrl(url, baseOrigin(config.endpoint));
  }
  const resource = await readProtectedResource(config.endpoint, readMetadata, {
    previousIssuer: session.issuer, metadataUrl: url,
  });
  const advertised = new Set(resource?.scopes);
  return resource && missing.every(scope => advertised.has(scope)) ? resource.url : null;
};

export const discoverRemoteMcpOAuth = async (config, {
  resourceDiscovery = false, previousResourceIssuer = null, previousClientId = null,
  resourceMetadataUrl = null, probeResourceMetadata = null, oidcMetadataUrl = null, requiredResourceScopes = [],
  includeCatalogScopes = false, ...options
} = {}) => {
  const usesStaticClient = config.authentication?.clientRegistration === "static";
  const clientIssuer = config.authentication?.clientIssuer;
  const tokenAuthMethod = config.authentication?.tokenEndpointAuthMethod ?? "none";
  const resumingMetadataClient = !usesStaticClient && previousClientId === REMOTE_MCP_CLIENT_METADATA_ID;
  const readMetadata = (url, signal = options.signal) => readRemoteMcpOAuthMetadata(url, {
    ...options, signal,
    identifyNodeClient: usesStaticClient,
  });
  let issuer = clientIssuer ?? baseOrigin(config.endpoint);
  let metadata;
  let legacyRefusal;
  let resource;
  let catalogDocument;
  if (!previousResourceIssuer && !resourceMetadataUrl) {
    // Existing providers keep their successful same-origin flow. A conclusive
    // HTTP refusal can mean their OAuth server is only advertised by the MCP.
    try {
      metadata = oidcMetadataUrl || clientIssuer
        ? await readIssuerMetadata(issuer, readMetadata, { pinnedUrl: oidcMetadataUrl })
        : await readMetadata(authorizationMetadataUrls(issuer)[0]);
    } catch (error) {
      if (!resourceDiscovery || !isMetadataAccessRefusal(error)) throw error;
      legacyRefusal = error;
    }
  }
  if (previousResourceIssuer || resourceMetadataUrl
    || (resourceDiscovery && !clientIssuer && !oidcMetadataUrl && (!metadata || metadata.statusCode === 404))) {
    let document = await readProtectedResource(config.endpoint, readMetadata, {
      previousIssuer: previousResourceIssuer, metadataUrl: resourceMetadataUrl,
    });
    if (!document && !previousResourceIssuer && !resourceMetadataUrl && probeResourceMetadata) {
      resourceMetadataUrl = await probeResourceMetadata(options.signal);
      if (resourceMetadataUrl) {
        document = await readProtectedResource(config.endpoint, readMetadata, { metadataUrl: resourceMetadataUrl });
      }
    }
    // null означает, что стандартные пути и доступный probe уже проверены.
    // Не выполняем второй анонимный handshake при резервном поиске issuer.
    catalogDocument = document;
    if (document) {
      const resourceIssuer = document.issuer;
      const advertised = new Set(document.scopes);
      if (requiredResourceScopes.some(scope => !advertised.has(scope))) {
        throw fail("REMOTE_MCP_OAUTH_SCOPE_MISMATCH", "MCP больше не объявляет запрошенные права. Проверьте доступ заново.");
      }
      if (clientIssuer && resourceIssuer !== clientIssuer) {
        throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "Сервер авторизации не совпал с issuer конфиденциального клиента.");
      }
      issuer = resourceIssuer;
      resource = config.endpoint;
      metadata = await readIssuerMetadata(issuer, readMetadata, { pinnedUrl: oidcMetadataUrl });
    } else if (previousResourceIssuer) {
      throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "MCP-ресурс больше не объявляет OAuth issuer сохранённой сессии.");
    } else if (resourceMetadataUrl) {
      throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "Метаданные из Bearer challenge не объявляют OAuth issuer для этого MCP-ресурса.");
    } else {
      metadata = await readIssuerMetadata(issuer, readMetadata, { prior: metadata ?? legacyRefusal });
    }
  }
  if (!metadata) throw legacyRefusal;
  const origin = baseOrigin(issuer);
  // Успешный запрос к серверу авторизации сам по себе ничего не говорит о
  // правах конкретного MCP. Один issuer может обслуживать несколько API.
  // Если для выбора issuer уже прочли нужный документ, используем тот же снимок.
  let catalog;
  if (includeCatalogScopes && usesCatalogOAuthScopes(config)) {
    if (catalogDocument === undefined && metadata.statusCode !== 404) {
      catalogDocument = await readCatalogPermissions(config, { issuer }, readMetadata, options.signal, probeResourceMetadata);
    }
    const scopes = catalogPermissionNames(catalogDocument);
    // Сохраняем и нестандартный URL, когда документ пока объявляет только
    // минимум. Новое право может появиться там уже после выдачи токена.
    if (catalogDocument) {
      resource = config.endpoint;
      resourceMetadataUrl = catalogDocument.url;
      catalog = { catalogScopes: scopes };
    }
  }
  if (metadata.statusCode === 404) {
    if (usesStaticClient || resumingMetadataClient || resource || oidcMetadataUrl) {
      throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth server не опубликовал метаданные.");
    }
    // The legacy protocol defines these fallback paths. A timeout,
    // 5xx or malformed document never causes this fallback.
    return {
      issuer: origin,
      authorizationEndpoint: `${origin}/authorize`,
      tokenEndpoint: `${origin}/token`,
      registrationEndpoint: `${origin}/register`,
    };
  }
  const value = metadata.body;
  // Keep the existing registration path for releases whose provider offers
  // DCR. Otherwise a third-party issuer can opt into the host's public
  // metadata client. Refresh keeps the original client even if DCR is added.
  const usesMetadataClient = resumingMetadataClient
    || (!usesStaticClient && resourceDiscovery && previousClientId === null
      && !value?.registration_endpoint && value?.client_id_metadata_document_supported === true);
  if (value?.issuer !== issuer || (!usesStaticClient && !usesMetadataClient && !value.registration_endpoint)) {
    throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth issuer или registration endpoint не прошёл проверку.");
  }
  if (
    ((usesMetadataClient || metadata.oidcMetadataUrl) && previousClientId === null
      && !Array.isArray(value.code_challenge_methods_supported))
    || (Array.isArray(value.code_challenge_methods_supported)
      && !value.code_challenge_methods_supported.includes("S256"))
  ) {
    throw fail("REMOTE_MCP_OAUTH_PKCE_UNSUPPORTED", "OAuth server не объявил PKCE S256.");
  }
  if (usesStaticClient) {
    const methods = value.token_endpoint_auth_methods_supported
      ?? (tokenAuthMethod === "client_secret_basic" ? ["client_secret_basic"] : []);
    if (!Array.isArray(value.code_challenge_methods_supported)
      || !Array.isArray(methods) || !methods.includes(tokenAuthMethod)) {
      throw fail("REMOTE_MCP_OAUTH_METADATA_INVALID", "OAuth server должен поддерживать PKCE S256 и объявленный метод входа клиента.");
    }
  }
  return {
    issuer,
    ...catalog,
    ...(resource ? { resource } : {}),
    ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
    ...(metadata.oidcMetadataUrl ? { oidcMetadataUrl: metadata.oidcMetadataUrl } : {}),
    authorizationEndpoint: sameOriginUrl(value.authorization_endpoint, origin),
    tokenEndpoint: sameOriginUrl(value.token_endpoint, origin),
    ...(tokenAuthMethod === "private_key_jwt" && Array.isArray(value.token_endpoint_auth_signing_alg_values_supported)
      ? { assertionAlgorithms: value.token_endpoint_auth_signing_alg_values_supported } : {}),
    // A published public client is bound to this issuer. Never use a provider's
    // registration endpoint for that client, even when the provider offers DCR.
    registrationEndpoint: usesStaticClient || usesMetadataClient
      ? null : sameOriginUrl(value.registration_endpoint, origin),
    ...(usesMetadataClient ? { metadataClientId: REMOTE_MCP_CLIENT_METADATA_ID } : {}),
  };
};

export const validateRemoteMcpOAuthClientCredential = (method, credential) => {
  if (typeof credential !== "string" || !credential.trim() || Buffer.byteLength(credential, "utf8") > 8192
    || credential.includes("\0")) {
    throw fail("REMOTE_MCP_OAUTH_CLIENT_CREDENTIAL_REQUIRED", "Введите OAuth credential в защищённой локальной форме.");
  }
  if (method !== "private_key_jwt") return null;
  try {
    const key = crypto.createPrivateKey({ key: credential, format: "pem" });
    if (key.asymmetricKeyType === "rsa" && key.asymmetricKeyDetails.modulusLength >= 2048) return { key, alg: "RS256" };
    if (key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails.namedCurve === "prime256v1") return { key, alg: "ES256" };
  } catch { /* Do not reflect key input or crypto parser output. */ }
  throw fail("REMOTE_MCP_OAUTH_CLIENT_KEY_INVALID", "Для private_key_jwt нужен открываемый PEM-ключ RSA (от 2048 бит) или P-256.");
};

const tokenExchangeRequest = (authentication, metadata, formFields, credential, signal) => {
  const body = new URLSearchParams(formFields);
  const method = authentication.tokenEndpointAuthMethod;
  let authorization;
  if (method) {
    const signingKey = validateRemoteMcpOAuthClientCredential(method, credential);
    if (metadata.issuer !== authentication.clientIssuer) {
      throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "OAuth credential привязан к другому issuer.");
    }
    if (method === "client_secret_basic") {
      // OAuth client authentication uses form-encoding before HTTP Basic.
      const encode = (value) => new URLSearchParams({ v: value }).toString().slice(2);
      authorization = `Basic ${Buffer.from(`${encode(formFields.client_id)}:${encode(credential)}`, "utf8").toString("base64")}`;
      body.delete("client_id");
    } else if (method === "client_secret_post") {
      body.set("client_secret", credential);
    } else {
      const { alg, key } = signingKey;
      if (metadata.assertionAlgorithms && !metadata.assertionAlgorithms.includes(alg)) {
        throw fail("REMOTE_MCP_OAUTH_CLIENT_KEY_INVALID", "OAuth server не поддерживает алгоритм ключа клиента.");
      }
      const encode = (value) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
      const iat = Math.floor(Date.now() / 1000);
      const { clientId, clientKeyId } = authentication;
      const unsigned = `${encode({ alg, typ: "JWT", ...(clientKeyId ? { kid: clientKeyId } : {}) })}.${encode({
        iss: clientId, sub: clientId, aud: metadata.tokenEndpoint, iat, exp: iat + 60, jti: crypto.randomUUID(),
      })}`;
      const signature = crypto.sign("sha256", Buffer.from(unsigned, "utf8"),
        alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key);
      body.set("client_assertion_type", "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
      body.set("client_assertion", `${unsigned}.${signature.toString("base64url")}`);
    }
  }
  return {
    method: "POST", contentType: "application/x-www-form-urlencoded", body: body.toString(), signal,
    ...(authorization ? { authorization } : {}),
  };
};

// Only the fixed Fippo profile supplies validated public permission names.
// Never echo provider response fields or third-party skill scopes in errors.
export const assertOAuthScopes = (requested, granted, native = false) => {
  const available = new Set(granted);
  const missing = requested.filter(scope => !available.has(scope));
  if (missing.length) throw fail("REMOTE_MCP_OAUTH_SCOPE_MISMATCH", native
    ? `Fippo не предоставил права ${missing.join(", ")}. Не повторяйте вход для того же набора прав.`
    : "OAuth server не предоставил запрошенные scopes.");
};

const assertTokenScopes = (body, requestedScopes, native) => {
  if (typeof body?.scope !== "string") return; // RFC 6749 permits omission for an unchanged scope.
  assertOAuthScopes(requestedScopes, body.scope.split(/\s+/u), native);
};

const tokenFromResponse = (body, previousRefreshToken = null, maximumLifetimeSeconds = 86_400) => {
  if (
    typeof body?.token_type !== "string"
    || body.token_type.toLowerCase() !== "bearer"
    || typeof body.access_token !== "string"
    || body.access_token.length < 8
    || body.access_token.length > 16_384
    || /[\r\n\0]/u.test(body.access_token)
    || !Number.isFinite(body.expires_in)
    || body.expires_in <= 0
    || body.expires_in > maximumLifetimeSeconds
  ) {
    throw fail("REMOTE_MCP_OAUTH_TOKEN_INVALID", "OAuth token response не прошёл проверку.");
  }
  const refreshToken = body.refresh_token ?? previousRefreshToken;
  if (refreshToken !== null && (typeof refreshToken !== "string" || refreshToken.length < 8 || refreshToken.length > 16_384 || /[\r\n\0]/u.test(refreshToken))) {
    throw fail("REMOTE_MCP_OAUTH_TOKEN_INVALID", "OAuth refresh token не прошёл проверку.");
  }
  return {
    accessToken: body.access_token,
    refreshToken,
    expiresAt: Date.now() + body.expires_in * 1_000,
  };
};

const waitForOAuthCallback = async ({ issuer, openBrowserFn, buildAuthorizeUrl, signal, expiresAt, onManualAuthorization }) => {
  if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
  let expectedPort = 0;
  const state = crypto.randomBytes(32).toString("base64url");
  let resolveCallback;
  let rejectCallback;
  let callbackSettled = false;
  let browser;
  const openerController = new AbortController();
  const openerSignal = signal ? AbortSignal.any([signal, openerController.signal]) : openerController.signal;
  const callback = new Promise((resolve, reject) => {
    resolveCallback = value => { callbackSettled = true; resolve(value); };
    rejectCallback = error => { callbackSettled = true; reject(error); };
  });
  callback.catch(() => undefined);
  const server = http.createServer((incoming, outgoing) => {
    const host = `127.0.0.1:${expectedPort}`;
    if (
      incoming.method !== "GET"
      || callbackSettled
      || Date.now() >= expiresAt
      || incoming.headers.host !== host
      || incoming.socket.remoteAddress !== "127.0.0.1"
      || incoming.socket.localAddress !== "127.0.0.1"
      || incoming.socket.localPort !== expectedPort
    ) {
      outgoing.writeHead(403, { "cache-control": "no-store" }).end("Forbidden");
      return;
    }
    const url = new URL(incoming.url || "/", `http://${host}`);
    if (
      url.pathname !== "/callback"
      || url.searchParams.getAll("state").length !== 1
      || url.searchParams.get("state") !== state
      || url.searchParams.getAll("code").length > 1
      || url.searchParams.getAll("iss").length > 1
    ) {
      outgoing.writeHead(403, { "cache-control": "no-store" }).end("Forbidden");
      return;
    }
    if (url.searchParams.has("iss") && url.searchParams.get("iss") !== issuer) {
      outgoing.writeHead(403, { "cache-control": "no-store" }).end("Forbidden");
      rejectCallback(fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "OAuth callback issuer не совпал."));
      return;
    }
    const code = url.searchParams.get("code");
    if (!code || code.length > 4_096 || url.searchParams.has("error")) {
      outgoing.writeHead(400, { "cache-control": "no-store" }).end("Authorization failed");
      rejectCallback(fail("REMOTE_MCP_OAUTH_REJECTED", "OAuth-подключение отклонено."));
      return;
    }
    outgoing.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": LOCAL_FORM_CSP,
      "referrer-policy": "no-referrer",
    }).end(renderLocalFormMessage("Авторизация получена", "Ответ сервиса получен. Подключение проверяется в приложении; эту вкладку можно закрыть.", "pending"));
    resolveCallback(code);
  });
  let timeout;
  let onAbort;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    expectedPort = server.address().port;
    const redirectUri = `http://127.0.0.1:${expectedPort}/callback`;
    // One deadline covers registration, OS handoff and manual completion.
    // Polling or choosing a different browser never renews state/PKCE/port.
    timeout = setTimeout(() => rejectCallback(new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_TIMEOUT",
      OAUTH_TIMEOUT_MESSAGES.browser_confirmation, browser, "browser_confirmation")), Math.max(1, expiresAt - Date.now()));
    onAbort = () => rejectCallback(fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено."));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const handoff = (async () => {
      const authorizeUrl = await buildAuthorizeUrl({ redirectUri, state });
      if (callbackSettled) return callback;
      try { await openBrowserFn(authorizeUrl, { signal: openerSignal }); }
      catch (error) {
        // A valid callback may beat a slow OS helper. Cancellation and an
        // already terminal callback must never expose a stale manual link.
        if (callbackSettled) return callback;
        if (signal?.aborted) throw fail("REMOTE_MCP_OAUTH_CANCELLED", "OAuth-подключение отменено.");
        browser = browserOpenDiagnostics(error);
        if (!onManualAuthorization) throw new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_BROWSER_OPEN_FAILED",
          "Не удалось открыть OAuth-страницу в браузере.", browser);
        // The caller may return this START URL to the human via ordinary tool
        // output. Verifier, callback code and tokens remain process-only.
        onManualAuthorization(Object.freeze({ authorizationUrl: authorizeUrl,
          expiresAt: new Date(expiresAt).toISOString(), browser }));
      }
      return callback;
    })();
    const code = await Promise.race([callback, handoff]);
    return { code, redirectUri };
  } finally {
    openerController.abort();
    if (timeout) clearTimeout(timeout);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
};

export const connectRemoteMcpOAuth = async (
  config,
  { resolveEndpoint, openBrowserFn = openBrowser, httpJson = oauthHttpJson, signal,
    // Host-only options: the native Trelio client shares this SAME S256/state/
    // origin-bound callback engine. External skill declarations cannot set them.
    clientName = "Fippo Remote MCP host", resource = null, maximumLifetimeSeconds = 86_400,
    resourceDiscovery = false, resourceMetadataUrl, probeResourceMetadata, clientCredential,
    previousSession, additionalScopes = [], catalogChallengeScopes, allowCatalogConsent = true,
    publicClientId = null, onManualAuthorization, onAuthorizationReceived } = {},
) => {
  const expiresAt = Date.now() + OAUTH_CALLBACK_TIMEOUT_MS;
  const usesStaticClient = config.authentication.clientRegistration === "static";
  // The native Trelio shortcut remains a separate host-owned profile. The
  // external preregistered client ID comes from the validated provider release.
  if (publicClientId !== null && (usesStaticClient
    || (!legacyClients.has(publicClientId)
      && !(resource === FIPPO_MCP_RESOURCE && config.authentication.clientIssuer === "https://fippo.to"
        && fippoClients.has(publicClientId)))
    || config.endpoint !== resource
    || ![TRELIO_LEGACY_MCP_RESOURCE, FIPPO_MCP_RESOURCE].includes(resource))) {
    throw fail("REMOTE_MCP_OAUTH_PROFILE_INVALID", "Недопустимый public OAuth profile.");
  }
  // Только новый интерактивный вход запрашивает весь каталог. При повторном
  // входе сохраняем прежний набор. Расширение ограничено правами, которые
  // человек видел в предложении или запросила конкретная операция (HTTP 403).
  const firstCatalogLogin = allowCatalogConsent && isOAuthServerCatalog(config) && !previousSession;
  const dynamic = usesCatalogOAuthScopes(config) && !!previousSession;
  const existing = new Set(previousSession?.requestedScopes);
  const confirmed = new Set(catalogChallengeScopes);
  const requiredResourceScopes = dynamic ? additionalScopes.filter(scope => !existing.has(scope)) : [];
  const authorized = dynamic
    ? requiredResourceScopes.every(scope => resourceMetadataUrl && isRemoteMcpOAuthScope(scope)
      && confirmed.has(scope))
    : additionalScopes.every(scope => config.authentication.optionalScopes?.includes(scope));
  if (!authorized) {
    throw fail("REMOTE_MCP_OAUTH_SCOPE_MISMATCH", "Нет подтверждённого запроса на дополнительные права.");
  }
  const metadata = await withOAuthTimeoutStage("metadata", () =>
    discoverRemoteMcpOAuth(config, {
      resolveEndpoint, httpJson, signal, resourceDiscovery, probeResourceMetadata, requiredResourceScopes,
      includeCatalogScopes: firstCatalogLogin,
      resourceMetadataUrl: resourceMetadataUrl ?? previousSession?.resourceMetadataUrl,
      previousResourceIssuer: previousSession?.resource === config.endpoint || requiredResourceScopes.length
        ? previousSession.issuer : null,
      previousClientId: previousSession?.clientId === REMOTE_MCP_CLIENT_METADATA_ID ? previousSession.clientId : null,
      oidcMetadataUrl: previousSession?.oidcMetadataUrl,
    }));
  if (previousSession && previousSession.issuer !== metadata.issuer) {
    throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "Повторный вход должен использовать issuer сохранённой сессии.");
  }
  if (config.authentication.tokenEndpointAuthMethod) {
    validateRemoteMcpOAuthClientCredential(config.authentication.tokenEndpointAuthMethod, clientCredential);
  }
  const required = [...new Set([...config.authentication.scopes, ...additionalScopes])];
  const requestedScopes = firstCatalogLogin
    ? [...new Set([...required, ...(config.authentication.optionalScopes ?? metadata.catalogScopes ?? [])])]
    : required;
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const scopes = requestedScopes.join(" ");
  const fixedClientId = usesStaticClient
    ? config.authentication.clientId
    : publicClientId ?? metadata.metadataClientId ?? null;
  const oauthResource = metadata.resource ?? (usesStaticClient || metadata.metadataClientId
    ? config.endpoint : resource);
  let clientId = fixedClientId;
  const { code, redirectUri } = await waitForOAuthCallback({
    issuer: metadata.issuer,
    openBrowserFn,
    signal,
    expiresAt,
    onManualAuthorization,
    buildAuthorizeUrl: async ({ redirectUri: callbackUrl, state }) => {
      if (fixedClientId === null) {
        const registration = await withOAuthTimeoutStage("client_registration", () => httpJson(metadata.registrationEndpoint, {
          method: "POST",
          contentType: "application/json",
          body: JSON.stringify({
            client_name: clientName,
            application_type: "native",
            redirect_uris: [callbackUrl],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
            scope: scopes,
          }),
          signal,
        }, { resolveEndpoint }));
        clientId = registration.body?.client_id;
        if (
          typeof clientId !== "string"
          || !clientId
          || clientId.length > 1_024
          || registration.body?.token_endpoint_auth_method !== "none"
          || (Array.isArray(registration.body?.redirect_uris)
            && !registration.body.redirect_uris.includes(callbackUrl))
        ) {
          throw fail("REMOTE_MCP_OAUTH_REGISTRATION_INVALID", "OAuth client registration не вернул client_id.");
        }
      }
      const url = new URL(metadata.authorizationEndpoint);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", callbackUrl);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      url.searchParams.set("state", state);
      url.searchParams.set("scope", scopes);
      if (oauthResource !== null) url.searchParams.set("resource", oauthResource);
      return url.toString();
    },
  });
  onAuthorizationReceived?.();
  const tokenResponse = await withOAuthTimeoutStage("token_exchange", () => httpJson(metadata.tokenEndpoint,
    tokenExchangeRequest(config.authentication, metadata, {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      ...(oauthResource === null ? {} : { resource: oauthResource }),
    }, clientCredential, signal), { resolveEndpoint, identifyNodeClient: usesStaticClient }));
  if (isOAuthServerCatalog(config) && tokenResponse.body?.scope !== undefined && typeof tokenResponse.body.scope !== "string") {
    throw fail("REMOTE_MCP_OAUTH_SCOPE_MISMATCH", "Сервер вернул некорректный список выданных прав.");
  }
  assertTokenScopes(tokenResponse.body, required, [TRELIO_LEGACY_MCP_RESOURCE, FIPPO_MCP_RESOURCE].includes(resource));
  // По RFC 6749 §3.3 отсутствие scope означает выдачу всего запроса. При
  // частичном первом согласии не теряем рабочий вход и не приписываем токену
  // отклонённые права. Refresh проверит именно сохранённый набор. Неудачное
  // расширение, напротив, не должно вытеснять действующий вход.
  const granted = firstCatalogLogin && typeof tokenResponse.body?.scope === "string"
    ? new Set(tokenResponse.body.scope.split(/\s+/u)) : new Set(requestedScopes);
  const accepted = requestedScopes.filter(scope => granted.has(scope));
  // Расширение по другой причине не должно сбрасывать предыдущий выбор.
  const declined = (firstCatalogLogin ? requestedScopes : previousSession?.declinedCatalogScopes ?? [])
    .filter(scope => !granted.has(scope));
  return {
    issuer: metadata.issuer,
    ...(metadata.resource ? { resource: metadata.resource } : {}),
    ...(metadata.resourceMetadataUrl ? { resourceMetadataUrl: metadata.resourceMetadataUrl } : {}),
    ...(metadata.oidcMetadataUrl ? { oidcMetadataUrl: metadata.oidcMetadataUrl } : {}),
    clientId,
    ...(additionalScopes.length || firstCatalogLogin ? { requestedScopes: accepted } : {}),
    ...(declined.length && { declinedCatalogScopes: declined }),
    ...(config.authentication.tokenEndpointAuthMethod ? { clientCredential } : {}),
    ...tokenFromResponse(tokenResponse.body, null, maximumLifetimeSeconds),
  };
};

export const refreshRemoteMcpOAuth = async (
  config,
  session,
  { resolveEndpoint, httpJson = oauthHttpJson, signal } = {},
) => {
  if (!session.refreshToken) {
    throw fail("REMOTE_MCP_OAUTH_RECONNECT_REQUIRED", "OAuth-сессия истекла. Подключите Remote MCP заново.");
  }
  const usesStaticClient = config.authentication.clientRegistration === "static";
  if (usesStaticClient && session.clientId !== config.authentication.clientId) {
    throw fail("REMOTE_MCP_OAUTH_RECONNECT_REQUIRED", "OAuth клиент изменился. Подключите Remote MCP заново.");
  }
  const metadata = await discoverRemoteMcpOAuth(config, {
    resolveEndpoint, httpJson, signal,
    previousClientId: session.clientId,
    previousResourceIssuer: session.resource === config.endpoint ? session.issuer : null,
    resourceMetadataUrl: session.resource === config.endpoint ? session.resourceMetadataUrl : null,
    oidcMetadataUrl: session.oidcMetadataUrl,
  });
  if (metadata.issuer !== session.issuer) {
    throw fail("REMOTE_MCP_OAUTH_ISSUER_MISMATCH", "OAuth issuer изменился. Подключите Remote MCP заново.");
  }
  const response = await httpJson(metadata.tokenEndpoint,
    tokenExchangeRequest(config.authentication, metadata, {
      grant_type: "refresh_token",
      client_id: session.clientId,
      refresh_token: session.refreshToken,
      ...(metadata.resource || usesStaticClient || metadata.metadataClientId ? { resource: config.endpoint } : {}),
    }, session.clientCredential, signal), { resolveEndpoint, identifyNodeClient: usesStaticClient });
  assertTokenScopes(response.body, session.requestedScopes ?? config.authentication.scopes);
  return {
    ...session,
    ...tokenFromResponse(response.body, session.refreshToken),
  };
};
