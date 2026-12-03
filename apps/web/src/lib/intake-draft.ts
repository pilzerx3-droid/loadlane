import { z } from "zod";

// The draft that "Create from text" shows for review (ADR 0027).
export const draftSchema = z.object({
  customerText: z.string().nullable(),
  customerId: z.string().nullable(),
  customerName: z.string().nullable(),
  customerReference: z.string().nullable(),
  purchaseOrder: z.string().nullable(),
  weightLb: z.number().nullable(),
  pieces: z.number().nullable(),
  notes: z.string().nullable(),
  equipment: z.string().nullable(),
  transportMode: z.string().nullable(),
  freightCode: z.string().nullable(),
  stops: z.array(
    z.object({
      type: z.enum(["pickup", "delivery"]),
      placeText: z.string(),
      locationId: z.string().nullable(),
      locationName: z.string().nullable(),
      timezone: z.string().nullable(),
      windowStart: z.string().nullable(),
      windowEnd: z.string().nullable(),
      reference: z.string().nullable(),
      notes: z.string().nullable(),
    }),
  ),
  warnings: z.array(z.string()),
  complete: z.boolean(),
  /** Who read the text: the AI service, or plain rules when no AI key is set up. */
  source: z.enum(["ai", "rules"]),
});
export type IntakeDraft = z.infer<typeof draftSchema>;

export interface IntakeState {
  text?: string;
  draft?: IntakeDraft;
  message?: string;
}
