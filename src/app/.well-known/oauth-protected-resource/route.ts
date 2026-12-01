import { connection } from "next/server";
import { MCP_CORS_HEADERS } from "@/lib/mcp/auth";
import { getProtectedResourceMetadata, getRequestOrigin } from "@/lib/mcp/oauth";

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function GET(request: Request) {
  await connection();
  const origin = getRequestOrigin(request);
  return new Response(
    JSON.stringify(getProtectedResourceMetadata(origin, "/mcp"), null, 2),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...MCP_CORS_HEADERS,
      },
    }
  );
}
