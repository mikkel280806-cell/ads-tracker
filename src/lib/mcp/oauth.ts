import crypto from "node:crypto";
import { normalizeOriginUrl } from "@/lib/site-config";

const CLIENT_PREFIX = "flk_c.";
const CODE_PREFIX = "flk_code.";
const ACCESS_TOKEN_PREFIX = "flk_at.";
const REFRESH_TOKEN_PREFIX = "flk_rt.";

const CODE_TTL_SECONDS = 5 * 60;
const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;

export const DEFAULT_OAUTH_SCOPES = ["flake:read", "flake:write"] as const;

export interface SignedClientPayload {
  r: string[];
  n: string;
  m: string;
  iat: number;
}

export interface SignedAuthCodePayload {
  cid: string;
  ruri: string;
  cc: string;
  ccm: string;
  scp: string;
  res?: string;
  exp: number;
}

export interface SignedOAuthTokenPayload {
  typ: "access" | "refresh";
  sub: string;
  cid: string;
  scp: string;
  res?: string;
  iat: number;
  exp: number;
}

function getSigningSecret(): string | null {
  const key = process.env.FLAKE_MCP_API_KEY?.trim();
  return key || null;
}

function hmacSign(purpose: string, encodedPayload: string, secret: string): string {
  return crypto
    .createHmac("sha256", `${purpose}:${secret}`)
    .update(encodedPayload, "utf8")
    .digest("base64url");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function encodeSignedToken(prefix: string, purpose: string, payload: unknown): string {
  const secret = getSigningSecret();
  if (!secret) {
    throw new Error("FLAKE_MCP_API_KEY is not configured on the server.");
  }
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmacSign(purpose, encoded, secret);
  return `${prefix}${encoded}.${sig}`;
}

function decodeSignedToken<T>(
  token: string,
  prefix: string,
  purpose: string
): T | null {
  const secret = getSigningSecret();
  if (!secret || !token.startsWith(prefix)) return null;

  const rest = token.slice(prefix.length);
  const dotIdx = rest.indexOf(".");
  if (dotIdx <= 0) return null;

  const encoded = rest.slice(0, dotIdx);
  const sig = rest.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = hmacSign(purpose, encoded, secret);
  if (!timingSafeEqualStr(sig, expectedSig)) return null;

  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function getRequestOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const hostHeader = request.headers.get("host")?.split(",")[0]?.trim();
  const host = forwardedHost || hostHeader;

  if (host) {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const isLocal = host.startsWith("localhost") || host.startsWith("127.");
    const proto = forwardedProto || (isLocal ? "http" : "https");
    const normalized = normalizeOriginUrl(`${proto}://${host}`);
    if (normalized) return normalized;
  }

  return new URL(request.url).origin;
}

export function getProtectedResourceMetadata(origin: string, resourcePath = "/mcp") {
  const cleanPath = resourcePath.startsWith("/") ? resourcePath : `/${resourcePath}`;
  return {
    resource: `${origin}${cleanPath}`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [...DEFAULT_OAUTH_SCOPES],
    resource_name: "Flake",
    resource_documentation: `${origin}`,
    logo_uri: `${origin}/icons/icon-192.png`,
  };
}

export function getAuthorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_post",
      "client_secret_basic",
    ],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...DEFAULT_OAUTH_SCOPES],
    client_id_metadata_document_supported: true,
    logo_uri: `${origin}/icons/icon-192.png`,
  };
}

export function isSafeRedirectUri(uri: string): boolean {
  const trimmed = (uri || "").trim();
  if (!trimmed) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === "javascript:" || protocol === "data:" || protocol === "vbscript:") {
    return false;
  }
  if (protocol === "https:") return true;
  if (protocol === "http:") {
    const h = parsed.hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  }
  return /^[a-z][a-z0-9+.-]*:$/.test(protocol);
}

export function deriveClientSecret(clientId: string): string | null {
  const secret = getSigningSecret();
  if (!secret || !clientId) return null;
  const mac = crypto
    .createHmac("sha256", `client-secret:${secret}`)
    .update(clientId, "utf8")
    .digest("hex");
  return `flk_cs_${mac.slice(0, 40)}`;
}

export function createSignedClient(input: {
  clientName?: string;
  redirectUris: string[];
  authMethod?: string;
}) {
  const iat = Math.floor(Date.now() / 1000);
  const authMethod = (input.authMethod || "none").trim() || "none";
  const payload: SignedClientPayload = {
    r: input.redirectUris,
    n: (input.clientName || "MCP Client").trim().slice(0, 80),
    m: authMethod,
    iat,
  };

  const clientId = encodeSignedToken(CLIENT_PREFIX, "oauth-client", payload);
  const clientSecret =
    authMethod !== "none" ? deriveClientSecret(clientId) || undefined : undefined;

  return {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: iat,
    client_name: payload.n,
    redirect_uris: payload.r,
    token_endpoint_auth_method: authMethod,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

export function verifySignedClient(clientId: string): SignedClientPayload | null {
  if (!clientId) return null;
  return decodeSignedToken<SignedClientPayload>(clientId, CLIENT_PREFIX, "oauth-client");
}

export function verifyClientSecret(clientId: string, providedSecret: string): boolean {
  const expected = deriveClientSecret(clientId);
  if (!expected || !providedSecret) return false;
  return timingSafeEqualStr(expected, providedSecret.trim());
}

export function createAuthorizationCode(input: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope?: string;
  resource?: string;
}): string {
  const payload: SignedAuthCodePayload = {
    cid: input.clientId,
    ruri: input.redirectUri,
    cc: input.codeChallenge,
    ccm: input.codeChallengeMethod || "S256",
    scp: input.scope?.trim() || DEFAULT_OAUTH_SCOPES.join(" "),
    ...(input.resource ? { res: input.resource } : {}),
    exp: Math.floor(Date.now() / 1000) + CODE_TTL_SECONDS,
  };

  return encodeSignedToken(CODE_PREFIX, "oauth-code", payload);
}

export function verifyAuthorizationCode(code: string): SignedAuthCodePayload | null {
  const payload = decodeSignedToken<SignedAuthCodePayload>(
    code,
    CODE_PREFIX,
    "oauth-code"
  );
  if (!payload) return null;
  if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }
  return payload;
}

export function verifyPkce(
  codeVerifier: string,
  codeChallenge: string,
  method = "S256"
): boolean {
  const verifier = (codeVerifier || "").trim();
  const challenge = (codeChallenge || "").trim();
  if (!verifier || !challenge) return false;

  const upperMethod = (method || "S256").toUpperCase();
  if (upperMethod === "S256") {
    const computed = crypto.createHash("sha256").update(verifier, "utf8").digest("base64url");
    return timingSafeEqualStr(computed, challenge);
  }
  if (upperMethod === "PLAIN") {
    return timingSafeEqualStr(verifier, challenge);
  }
  return false;
}

export function mintOAuthTokens(input: {
  clientId: string;
  scope?: string;
  resource?: string;
}) {
  const now = Math.floor(Date.now() / 1000);
  const scope = input.scope?.trim() || DEFAULT_OAUTH_SCOPES.join(" ");

  const accessPayload: SignedOAuthTokenPayload = {
    typ: "access",
    sub: "flake-owner",
    cid: input.clientId,
    scp: scope,
    ...(input.resource ? { res: input.resource } : {}),
    iat: now,
    exp: now + ACCESS_TOKEN_TTL_SECONDS,
  };

  const refreshPayload: SignedOAuthTokenPayload = {
    typ: "refresh",
    sub: "flake-owner",
    cid: input.clientId,
    scp: scope,
    ...(input.resource ? { res: input.resource } : {}),
    iat: now,
    exp: now + REFRESH_TOKEN_TTL_SECONDS,
  };

  return {
    access_token: encodeSignedToken(ACCESS_TOKEN_PREFIX, "oauth-access", accessPayload),
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: encodeSignedToken(REFRESH_TOKEN_PREFIX, "oauth-refresh", refreshPayload),
    scope,
  };
}

export function verifyOAuthToken(
  token: string,
  expectedType: "access" | "refresh"
): SignedOAuthTokenPayload | null {
  const prefix = expectedType === "access" ? ACCESS_TOKEN_PREFIX : REFRESH_TOKEN_PREFIX;
  const purpose = expectedType === "access" ? "oauth-access" : "oauth-refresh";
  const payload = decodeSignedToken<SignedOAuthTokenPayload>(token, prefix, purpose);
  if (!payload || payload.typ !== expectedType) return null;
  if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }
  return payload;
}

export function verifyMasterApiKey(candidate: string): boolean {
  const configuredKey = getSigningSecret();
  const provided = (candidate || "").trim();
  if (!configuredKey || !provided) return false;

  const expectedDigest = crypto.createHash("sha256").update(configuredKey, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}
