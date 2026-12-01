import { MCP_CORS_HEADERS } from "@/lib/mcp/auth";

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function POST() {
  return new Response(JSON.stringify({ revoked: true }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...MCP_CORS_HEADERS,
    },
  });
}
