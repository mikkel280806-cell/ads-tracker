import { connection } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createFlakeMcpServer } from "@/lib/mcp/server";
import {
  buildWwwAuthenticateHeader,
  MCP_CORS_HEADERS,
  verifyMcpAuth,
  withCors,
} from "@/lib/mcp/auth";
import { getRequestOrigin } from "@/lib/mcp/oauth";
import { getMcpEndpointUrl } from "@/lib/site-config";

export const maxDuration = 60;

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...MCP_CORS_HEADERS,
      ...(extraHeaders || {}),
    },
  });
}

function unauthorizedResponse(request: Request, status: number, error: string) {
  const origin = getRequestOrigin(request);
  return jsonResponse(
    {
      error: "unauthorized",
      error_description: error,
    },
    status,
    status === 401
      ? { "WWW-Authenticate": buildWwwAuthenticateHeader(origin) }
      : undefined
  );
}

function normalizeAcceptHeader(request: Request): Request {
  const accept = request.headers.get("accept") || "";
  const hasJson = accept.includes("application/json");
  const hasSse = accept.includes("text/event-stream");
  if (hasJson && hasSse) return request;

  const headers = new Headers(request.headers);
  headers.set("accept", "application/json, text/event-stream");
  return new Request(request, { headers });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function GET(request: Request) {
  await connection();
  const accept = request.headers.get("accept") || "";
  const reqOrigin = getRequestOrigin(request);

  if (!accept.includes("text/event-stream")) {
    return jsonResponse({
      name: "Flake",
      version: "2.1.0",
      icon: `${reqOrigin}/icons/icon-192.png`,
      protocol: "streamable-http",
      mcpApps: true,
      uiResource: "ui://flake/app.html",
      endpoint: getMcpEndpointUrl(reqOrigin),
      skillUrl: `${reqOrigin}/mcp/skill.md`,
      indexedSearch: true,
      auth: [
        "OAuth 2.1 + PKCE (RFC 9728 / RFC 8414 / RFC 7591)",
        "Bearer token via Authorization: Bearer <FLAKE_MCP_API_KEY>",
      ],
      oauth: {
        protected_resource: `${reqOrigin}/.well-known/oauth-protected-resource`,
        authorization_server: `${reqOrigin}/.well-known/oauth-authorization-server`,
      },
      configured: Boolean(process.env.FLAKE_MCP_API_KEY?.trim()),
      toolsCount: 18,
      resourcesCount: 5,
      promptsCount: 6,
    });
  }

  const auth = verifyMcpAuth(request);
  if (!auth.ok) {
    return unauthorizedResponse(request, auth.status, auth.error);
  }

  return jsonResponse(
    {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed in stateless Streamable HTTP mode. Send POST requests.",
      },
      id: null,
    },
    405,
    { Allow: "POST, OPTIONS" }
  );
}

export async function POST(request: Request) {
  const auth = verifyMcpAuth(request);
  if (!auth.ok) {
    return unauthorizedResponse(request, auth.status, auth.error);
  }

  const reqOrigin = getRequestOrigin(request);
  const normalizedRequest = normalizeAcceptHeader(request);
  const server = createFlakeMcpServer(reqOrigin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(normalizedRequest);
    return withCors(response);
  } catch (err) {
    console.error("POST /api/mcp error:", err);
    return jsonResponse(
      {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : "Internal MCP server error",
        },
        id: null,
      },
      500
    );
  } finally {
    await Promise.allSettled([transport.close(), server.close()]);
  }
}

export async function DELETE(request: Request) {
  const auth = verifyMcpAuth(request);
  if (!auth.ok) {
    return unauthorizedResponse(request, auth.status, auth.error);
  }
  return jsonResponse({ ok: true, stateless: true }, 200);
}
