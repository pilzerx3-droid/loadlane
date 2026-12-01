import { redeemPhoneCode } from "../../../lib/phone-handoff";
import { redirectHome, withAuthDeps } from "../../../lib/route-helpers";

export const dynamic = "force-dynamic";

function page(status: number, message: string): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Phone sign-in</title><body style="font:16px system-ui;padding:24px;background:#101214;color:#f4f5f2"><p>${message}</p>`,
    {
      status,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    },
  );
}

/**
 * Development only (ADR 0031): the phone app posts the one-time code here. A dispatcher code gets a session
 * and the start page, a driver code gets the driver app. The code travels in the request body, never in the
 * address.
 */
export function POST(request: Request): Promise<Response> {
  return withAuthDeps(
    request,
    async (req, deps) => {
      const form = await req.formData().catch(() => undefined);
      const value = form?.get("code");
      const result = await redeemPhoneCode(typeof value === "string" ? value : "", deps);
      if (result.status === "disabled") return new Response("Not found", { status: 404 });
      if (result.status === "too_many") {
        return page(429, "Too many tries. Wait a minute, then ask for a new code on the computer.");
      }
      if (result.status === "invalid") {
        return page(
          400,
          "That code is not valid or has expired. Ask for a new one on the computer (it works once, for two minutes).",
        );
      }
      const headers = new Headers({ location: result.location, "cache-control": "no-store" });
      if (result.setCookie) headers.set("set-cookie", result.setCookie);
      return new Response(null, { status: 303, headers });
    },
    redirectHome,
  );
}
