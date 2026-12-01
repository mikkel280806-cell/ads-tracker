import { verifyMasterApiKey, verifyOAuthToken } from "@/lib/mcp/oauth";

export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-API-Key, Mcp-Session-Id, Last-Event-ID, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};

export type McpAuthResult =
  | { ok: true; authMode: "api_key" | "oauth" }
  | { ok: false; status: number; error: string };

export function buildWwwAuthenticateHeader(origin: string): string {
  return `Bearer realm="flake-mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource"`;
}

export function verifyMcpAuth(request: Request): McpAuthResult {
  const configuredKey = process.env.FLAKE_MCP_API_KEY?.trim();
  if (!configuredKey) {
    return {
      ok: false,
      status: 503,
      error: "FLAKE_MCP_API_KEY is not configured on the server.",
    };
  }

  const authHeader = request.headers.get("authorization") || "";
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = (bearerMatch?.[1] || request.headers.get("x-api-key") || "").trim();

  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Unauthorized. Provide a valid Bearer token or OAuth 2.1 access token.",
    };
  }

  if (verifyMasterApiKey(token)) {
    return { ok: true, authMode: "api_key" };
  }

  if (verifyOAuthToken(token, "access")) {
    return { ok: true, authMode: "oauth" };
  }

  return {
    ok: false,
    status: 401,
    error: "Unauthorized. Invalid or expired Bearer token.",
  };
}

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(MCP_CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
