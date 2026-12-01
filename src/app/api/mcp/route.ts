import { connection } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createFlakeMcpServer } from "@/lib/mcp/server";
import { MCP_CORS_HEADERS, verifyMcpAuth, withCors } from "@/lib/mcp/auth";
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

  if (!accept.includes("text/event-stream")) {
    const reqOrigin = new URL(request.url).origin;
    return jsonResponse({
      name: "Flake MCP Server",
      version: "1.0.0",
      protocol: "streamable-http",
      endpoint: getMcpEndpointUrl(reqOrigin),
      auth: "Bearer token via Authorization: Bearer <FLAKE_MCP_API_KEY>",
      configured: Boolean(process.env.FLAKE_MCP_API_KEY?.trim()),
      toolsCount: 15,
      resourcesCount: 2,
      promptsCount: 2,
    });
  }

  const auth = verifyMcpAuth(request);
  if (!auth.ok) {
    return jsonResponse({ error: auth.error }, auth.status);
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
    return jsonResponse({ error: auth.error }, auth.status);
  }

  const reqOrigin = new URL(request.url).origin;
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
    return jsonResponse({ error: auth.error }, auth.status);
  }
  return jsonResponse({ ok: true, stateless: true }, 200);
}
