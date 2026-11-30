import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { loadSession } from "../../../../../lib/auth-routes";
import { cookieNames } from "../../../../../lib/cookies";
import { getAuthDeps } from "../../../../../lib/deps";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Hands the claim PDF to the signed-in person's browser. The API checks the permission and the organization. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) return new NextResponse("Not found", { status: 404 });
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const session = await loadSession(sessionId, deps);
  if (!session) return NextResponse.redirect(new URL("/", deps.config.appUrl));
  if (!session.activeOrganizationId) return new NextResponse("Forbidden", { status: 403 });
  let response: Response;
  try {
    response = await fetch(`${deps.config.apiUrl}/v1/detention/claims/${id}/pdf`, {
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "x-organization-id": session.activeOrganizationId,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return new NextResponse("Unavailable", { status: 503 });
  }
  if (response.status === 403) return new NextResponse("Forbidden", { status: 403 });
  if (response.status === 404) return new NextResponse("Not found", { status: 404 });
  if (!response.ok) return new NextResponse("Unavailable", { status: 503 });
  const headers = new Headers();
  for (const name of ["content-type", "content-disposition", "content-length", "cache-control"]) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("x-content-type-options", "nosniff");
  return new Response(response.body, { status: 200, headers });
}
