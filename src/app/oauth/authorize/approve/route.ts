import { NextResponse } from "next/server";
import {
  createAuthorizationCode,
  DEFAULT_OAUTH_SCOPES,
  isSafeRedirectUri,
  verifyMasterApiKey,
  verifySignedClient,
} from "@/lib/mcp/oauth";

interface ApproveBody {
  decision?: "approve" | "deny";
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
  api_key?: string;
}

export async function POST(request: Request) {
  let body: ApproveBody;
  try {
    body = (await request.json()) as ApproveBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Ugyldig forespørgsel." },
      { status: 400 }
    );
  }

  const clientId = (body.client_id || "").trim();
  const redirectUri = (body.redirect_uri || "").trim();
  const codeChallenge = (body.code_challenge || "").trim();
  const codeChallengeMethod = (body.code_challenge_method || "S256").trim();
  const state = body.state;
  const scope = (body.scope || "").trim() || DEFAULT_OAUTH_SCOPES.join(" ");
  const resource = body.resource?.trim() || undefined;

  if (!clientId || !redirectUri) {
    return NextResponse.json(
      { ok: false, error: "Manglende OAuth client_id eller redirect_uri." },
      { status: 400 }
    );
  }

  const signedClient = verifySignedClient(clientId);
  if (signedClient) {
    if (!signedClient.r.includes(redirectUri)) {
      return NextResponse.json(
        { ok: false, error: "redirect_uri matcher ikke registreret OAuth-klient." },
        { status: 400 }
      );
    }
  } else if (!isSafeRedirectUri(redirectUri)) {
    return NextResponse.json(
      { ok: false, error: "Ugyldig redirect_uri." },
      { status: 400 }
    );
  }

  const targetUrl = new URL(redirectUri);

  if (body.decision === "deny") {
    targetUrl.searchParams.set("error", "access_denied");
    targetUrl.searchParams.set("error_description", "Brugeren afviste adgang.");
    if (state) targetUrl.searchParams.set("state", state);
    return NextResponse.json({ ok: true, redirectUrl: targetUrl.toString() });
  }

  if (!codeChallenge) {
    return NextResponse.json(
      { ok: false, error: "Manglende PKCE code_challenge." },
      { status: 400 }
    );
  }

  if (!verifyMasterApiKey(body.api_key || "")) {
    return NextResponse.json(
      {
        ok: false,
        error: "Forkert Flake MCP API-nøgle. Tjek nøglen og prøv igen.",
      },
      { status: 401 }
    );
  }

  const code = createAuthorizationCode({
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    scope,
    resource,
  });

  targetUrl.searchParams.set("code", code);
  if (state) targetUrl.searchParams.set("state", state);

  return NextResponse.json({ ok: true, redirectUrl: targetUrl.toString() });
}
