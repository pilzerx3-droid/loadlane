// Claim statuses of Loadlane Detention (ADR 0026). The only definition: the API checks every change
// against it and the web app offers only the changes it allows.

export const CLAIM_STATUSES = [
  "draft",
  "sent",
  "approved",
  "disputed",
  "paid",
  "written_off",
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  approved: "Approved",
  disputed: "Disputed",
  paid: "Paid",
  written_off: "Written off",
};

/** Allowed next statuses. Paid and written off are final. Draft becomes sent only by sending the claim. */
export const CLAIM_TRANSITIONS: Record<ClaimStatus, readonly ClaimStatus[]> = {
  draft: ["sent", "written_off"],
  sent: ["approved", "disputed", "paid", "written_off"],
  approved: ["paid", "disputed", "written_off"],
  disputed: ["approved", "paid", "written_off"],
  paid: [],
  written_off: [],
};

export function canClaimTransition(from: ClaimStatus, to: ClaimStatus): boolean {
  return CLAIM_TRANSITIONS[from].includes(to);
}

export function isClaimStatus(value: unknown): value is ClaimStatus {
  return typeof value === "string" && (CLAIM_STATUSES as readonly string[]).includes(value);
}

/** Statuses in which the amount counts as billed to the customer. */
export const BILLED_CLAIM_STATUSES: readonly ClaimStatus[] = [
  "sent",
  "approved",
  "disputed",
  "paid",
];
