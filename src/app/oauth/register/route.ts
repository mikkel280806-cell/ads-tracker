import { MCP_CORS_HEADERS } from "@/lib/mcp/auth";
import { createSignedClient, isSafeRedirectUri } from "@/lib/mcp/oauth";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...MCP_CORS_HEADERS,
    },
  });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function POST(request: Request) {
  if (!process.env.FLAKE_MCP_API_KEY?.trim()) {
    return json(
      {
        error: "server_error",
        error_description: "FLAKE_MCP_API_KEY is not configured on the server.",
      },
      503
    );
  }

  let body: {
    client_name?: string;
    redirect_uris?: string[];
    token_endpoint_auth_method?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json(
      { error: "invalid_client_metadata", error_description: "Invalid JSON body." },
      400
    );
  }

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u): u is string => typeof u === "string" && isSafeRedirectUri(u))
    : [];

  if (redirectUris.length === 0) {
    return json(
      {
        error: "invalid_redirect_uri",
        error_description: "At least one valid redirect_uri is required.",
      },
      400
    );
  }

  const client = createSignedClient({
    clientName: body.client_name,
    redirectUris,
    authMethod: body.token_endpoint_auth_method,
  });

  return json(client, 201);
}
