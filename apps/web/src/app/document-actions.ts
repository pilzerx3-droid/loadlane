"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cookieNames } from "../lib/cookies";
import { getAuthDeps } from "../lib/deps";
import { deleteDocument, setDocumentShared, uploadDocument } from "../lib/documents";

// Server actions for documents. The API checks content, size, permission and organization again.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function currentSession() {
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  return { deps, sessionId };
}

/** Uploads the chosen file to a transport. Problems come back as `?problem=document_...` on the page. */
export async function uploadDocumentAction(transportId: string, formData: FormData): Promise<void> {
  if (!UUID_PATTERN.test(transportId)) redirect("/transports");
  const files = formData.getAll("file").filter((entry): entry is File => entry instanceof File);
  const type = formData.get("type");
  const { deps, sessionId } = await currentSession();
  // Several files can be sent at once; the first problem stops the rest and is shown on the page.
  let result: Awaited<ReturnType<typeof uploadDocument>> = files.length === 0 ? "missing" : "done";
  for (const file of files) {
    result = await uploadDocument(
      sessionId,
      transportId,
      file,
      typeof type === "string" ? type : "",
      deps,
    );
    if (result !== "done") break;
  }
  if (result === "signed_out") redirect("/");
  redirect(
    result === "done"
      ? `/transports/${transportId}#files`
      : `/transports/${transportId}?problem=document_${result}#files`,
  );
}

/** Releases a file to the customer's tracking page, or takes it back. */
export async function shareDocumentAction(
  transportId: string,
  documentId: string,
  shared: boolean,
): Promise<void> {
  if (!UUID_PATTERN.test(transportId) || !UUID_PATTERN.test(documentId)) redirect("/transports");
  const { deps, sessionId } = await currentSession();
  const result = await setDocumentShared(sessionId, documentId, shared, deps);
  if (result === "signed_out") redirect("/");
  redirect(
    result === "done"
      ? `/transports/${transportId}#files`
      : `/transports/${transportId}?problem=document_${result}#files`,
  );
}

/** Removes a document from its transport. */
export async function deleteDocumentAction(transportId: string, documentId: string): Promise<void> {
  if (!UUID_PATTERN.test(transportId) || !UUID_PATTERN.test(documentId)) redirect("/transports");
  const { deps, sessionId } = await currentSession();
  const result = await deleteDocument(sessionId, documentId, deps);
  if (result === "signed_out") redirect("/");
  redirect(
    result === "done"
      ? `/transports/${transportId}`
      : `/transports/${transportId}?problem=document_${result}`,
  );
}
