import { MCP_CORS_HEADERS } from "@/lib/mcp/auth";
import {
  mintOAuthTokens,
  verifyAuthorizationCode,
  verifyClientSecret,
  verifyOAuthToken,
  verifyPkce,
  verifySignedClient,
} from "@/lib/mcp/oauth";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      ...MCP_CORS_HEADERS,
    },
  });
}

function oauthError(error: string, description: string, status = 400) {
  return json({ error, error_description: description }, status);
}

async function parseTokenRequestBody(request: Request): Promise<Record<string, string>> {
  const ct = (request.headers.get("content-type") || "").toLowerCase();
  const raw = await request.text();

  if (ct.includes("application/json")) {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
    return out;
  }

  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

function extractBasicClientAuth(request: Request): { clientId?: string; clientSecret?: string } {
  const auth = request.headers.get("authorization") || "";
  const match = auth.match(/^Basic\s+(.+)$/i);
  if (!match) return {};
  try {
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    if (idx < 0) return {};
    return {
      clientId: decodeURIComponent(decoded.slice(0, idx)),
      clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
    };
  } catch {
    return {};
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function POST(request: Request) {
  if (!process.env.FLAKE_MCP_API_KEY?.trim()) {
    return oauthError(
      "server_error",
      "FLAKE_MCP_API_KEY is not configured on the server.",
      503
    );
  }

  let params: Record<string, string>;
  try {
    params = await parseTokenRequestBody(request);
  } catch {
    return oauthError("invalid_request", "Malformed token request body.");
  }

  const basic = extractBasicClientAuth(request);
  const grantType = (params.grant_type || "").trim();
  const clientId = (params.client_id || basic.clientId || "").trim();
  const clientSecret = (params.client_secret || basic.clientSecret || "").trim();

  if (grantType === "authorization_code") {
    const code = (params.code || "").trim();
    const redirectUri = (params.redirect_uri || "").trim();
    const codeVerifier = (params.code_verifier || "").trim();

    if (!code || !redirectUri || !codeVerifier) {
      return oauthError(
        "invalid_request",
        "code, redirect_uri, and code_verifier are required."
      );
    }

    const authCode = verifyAuthorizationCode(code);
    if (!authCode) {
      return oauthError("invalid_grant", "Authorization code is invalid or expired.");
    }

    if (clientId && authCode.cid !== clientId) {
      return oauthError("invalid_grant", "client_id does not match authorization code.");
    }

    if (authCode.ruri !== redirectUri) {
      return oauthError("invalid_grant", "redirect_uri does not match authorization code.");
    }

    const signedClient = verifySignedClient(authCode.cid);
    if (signedClient && signedClient.m !== "none" && clientSecret) {
      if (!verifyClientSecret(authCode.cid, clientSecret)) {
        return oauthError("invalid_client", "Invalid client_secret.", 401);
      }
    }

    if (!verifyPkce(codeVerifier, authCode.cc, authCode.ccm)) {
      return oauthError("invalid_grant", "PKCE code_verifier verification failed.");
    }

    const tokens = mintOAuthTokens({
      clientId: authCode.cid,
      scope: authCode.scp,
      resource: authCode.res,
    });
    return json(tokens, 200);
  }

  if (grantType === "refresh_token") {
    const refreshToken = (params.refresh_token || "").trim();
    if (!refreshToken) {
      return oauthError("invalid_request", "refresh_token is required.");
    }

    const verified = verifyOAuthToken(refreshToken, "refresh");
    if (!verified) {
      return oauthError("invalid_grant", "Refresh token is invalid or expired.");
    }

    if (clientId && verified.cid !== clientId) {
      return oauthError("invalid_grant", "client_id does not match refresh token.");
    }

    const tokens = mintOAuthTokens({
      clientId: verified.cid,
      scope: params.scope?.trim() || verified.scp,
      resource: verified.res,
    });
    return json(tokens, 200);
  }

  return oauthError(
    "unsupported_grant_type",
    `Unsupported grant_type "${grantType || "empty"}".`
  );
}
