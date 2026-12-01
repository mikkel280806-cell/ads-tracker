import { connection } from "next/server";
import { MCP_CORS_HEADERS } from "@/lib/mcp/auth";
import { getProtectedResourceMetadata, getRequestOrigin } from "@/lib/mcp/oauth";

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ resource: string[] }> }
) {
  await connection();
  const { resource } = await context.params;
  const resourcePath =
    Array.isArray(resource) && resource.length > 0 ? `/${resource.join("/")}` : "/mcp";
  const origin = getRequestOrigin(request);

  return new Response(
    JSON.stringify(getProtectedResourceMetadata(origin, resourcePath), null, 2),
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
