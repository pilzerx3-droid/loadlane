import { z } from "zod";

// The bid draft that "Read a reply" returns (ADR 0027).
export const replyDraftSchema = z.object({
  carrierId: z.string().nullable(),
  carrierName: z.string().nullable(),
  priceCents: z.number().nullable(),
  note: z.string().nullable(),
  declined: z.boolean(),
  warnings: z.array(z.string()),
  ready: z.boolean(),
});
export type ReplyDraft = z.infer<typeof replyDraftSchema>;

export interface ReplyState {
  text?: string;
  draft?: ReplyDraft;
  message?: string;
}
