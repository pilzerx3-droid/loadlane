import { Download, Eye, EyeOff, FileText, Image as ImageIcon, Trash2 } from "lucide-react";
import { Badge, Button, Card } from "@loadlane/ui";
import {
  deleteDocumentAction,
  shareDocumentAction,
  uploadDocumentAction,
} from "../app/document-actions";
import { documentTypeLabel, formatBytes, type DocumentItem } from "../lib/documents";
import { DocumentDropzone } from "./document-dropzone";

/**
 * Files of a transport. This is the card people hand on to customers, so it sits at the top of the
 * page: a large upload area, then one tile per file with download, release-to-customer and remove.
 * Files are internal until staff release them one by one.
 */
export function DocumentsCard({
  transportId,
  documents,
  canManage,
  timeZone,
}: {
  transportId: string;
  documents: DocumentItem[];
  canManage: boolean;
  timeZone: string;
}) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
  });
  const sharedCount = documents.filter((document) => document.sharedWithCustomerAt).length;
  return (
    <Card id="files" className="scroll-mt-6 space-y-4 border-accent/60 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold tracking-tight">Files</h2>
          <Badge variant="positive" className="text-sm font-semibold">
            {documents.length}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {documents.length === 0
            ? "Nothing attached yet"
            : `${sharedCount} of ${documents.length} visible to the customer`}
        </p>
      </div>

      {canManage ? (
        <DocumentDropzone action={uploadDocumentAction.bind(null, transportId)} />
      ) : null}

      {documents.length === 0 ? (
        !canManage ? (
          <p className="text-sm text-muted-foreground">No documents attached yet.</p>
        ) : null
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {documents.map((document) => {
            const isImage = document.contentType.startsWith("image/");
            const shared = document.sharedWithCustomerAt !== null;
            const Icon = isImage ? ImageIcon : FileText;
            return (
              <li
                key={document.id}
                className="flex min-w-0 flex-col gap-3 rounded-control border border-border p-3"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-muted">
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <a
                      href={`/documents/${document.id}/download`}
                      className="block truncate font-semibold hover:underline"
                      title={document.filename}
                    >
                      {document.filename}
                    </a>
                    <p className="text-xs text-muted-foreground">
                      {documentTypeLabel(document.type)} · {formatBytes(document.sizeBytes)} ·{" "}
                      {format.format(new Date(document.createdAt))}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {document.uploadedBy?.displayName ?? "Driver (via link)"}
                    </p>
                  </div>
                  <Badge variant={shared ? "positive" : "neutral"}>
                    {shared ? "Customer can see" : "Internal"}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <a href={`/documents/${document.id}/download`}>
                      <Download aria-hidden="true" /> Download
                    </a>
                  </Button>
                  {canManage ? (
                    <>
                      <form
                        action={shareDocumentAction.bind(null, transportId, document.id, !shared)}
                      >
                        <Button type="submit" size="sm" variant={shared ? "ghost" : "solid"}>
                          {shared ? (
                            <>
                              <EyeOff aria-hidden="true" /> Hide from customer
                            </>
                          ) : (
                            <>
                              <Eye aria-hidden="true" /> Share with customer
                            </>
                          )}
                        </Button>
                      </form>
                      <form action={deleteDocumentAction.bind(null, transportId, document.id)}>
                        <Button type="submit" variant="ghost" size="sm">
                          <Trash2 aria-hidden="true" /> Remove
                        </Button>
                      </form>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {documents.length > 0 && canManage ? (
        <p className="text-xs text-muted-foreground">
          Shared files appear on the customer's tracking page. Create a tracking link below if the
          customer does not have one yet.
        </p>
      ) : null}
    </Card>
  );
}
