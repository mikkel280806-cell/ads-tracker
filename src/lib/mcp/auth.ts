import crypto from "node:crypto";

export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-API-Key, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

export type McpAuthResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

function sha256(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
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
      error: "Unauthorized. Provide a valid Bearer token via Authorization header.",
    };
  }

  const expectedDigest = sha256(configuredKey);
  const providedDigest = sha256(token);
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      ok: false,
      status: 401,
      error: "Unauthorized. Invalid MCP API key.",
    };
  }

  return { ok: true };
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
