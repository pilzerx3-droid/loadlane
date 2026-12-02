import { NextResponse } from "next/server";
import { getAuthDeps } from "../../../../../lib/deps";
import { fetchSharedDocument } from "../../../../../lib/tracking-links";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Hands a file that the sender released to the customer's browser. The tracking token is the credential. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string; id: string }> },
): Promise<Response> {
  const { token, id } = await params;
  if (!UUID_PATTERN.test(id)) return new NextResponse("Not found", { status: 404 });
  const result = await fetchSharedDocument(getAuthDeps().config.apiUrl, token, id);
  if (result.status === "not_found") return new NextResponse("Not found", { status: 404 });
  if (result.status !== "ok") return new NextResponse("Unavailable", { status: 503 });

  const headers = new Headers();
  for (const name of [
    "content-type",
    "content-disposition",
    "content-length",
    "x-content-type-options",
    "content-security-policy",
    "cache-control",
  ]) {
    const value = result.response.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("referrer-policy", "no-referrer");
  return new Response(result.response.body, { status: 200, headers });
}
