import { z } from "zod";
import { apiRequest } from "./api-client";
import { loadSession, type AuthDeps } from "./auth-routes";

export const alertMailSchema = z.object({
  recipient: z.string().nullable(),
  enabled: z.boolean(),
  mailConfigured: z.boolean(),
});
export type AlertMailSettings = z.infer<typeof alertMailSchema>;

export type SaveAlertMailResult =
  { status: "saved" } | { status: "invalid" | "forbidden" | "signed_out" | "unavailable" };

export async function saveAlertMail(
  sessionId: string | undefined,
  input: { recipient: string; enabled: boolean },
  deps: AuthDeps,
  fetchFn: typeof fetch = fetch,
): Promise<SaveAlertMailResult> {
  const session = await loadSession(sessionId, deps);
  if (!sessionId || !session) return { status: "signed_out" };
  if (!session.activeOrganizationId) return { status: "forbidden" };
  const result = await apiRequest({
    apiUrl: deps.config.apiUrl,
    accessToken: session.accessToken,
    organizationId: session.activeOrganizationId,
    path: "/v1/alert-mail",
    method: "PUT",
    json: input,
    schema: alertMailSchema,
    fetchFn,
  });
  if (result.ok) return { status: "saved" };
  if (result.status === 401) return { status: "signed_out" };
  if (result.status === 403) return { status: "forbidden" };
  if (result.status === 400) return { status: "invalid" };
  deps.log(`Saving the alert mail setting failed with HTTP ${result.status}`);
  return { status: "unavailable" };
}
