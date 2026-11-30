// Messages for the `?problem=` codes that the Detention actions send back to their pages.
export const DETENTION_PROBLEMS: Record<string, string> = {
  stop_not_finished: "The truck has not arrived and left yet, so there is nothing to claim.",
  no_detention: "The truck left within the free time, so there is no detention to claim.",
  claim_forfeited: "The truck arrived late and this customer's rule forfeits the claim.",
  claim_exists: "This stop already has a claim, so its times can no longer be changed.",
  events_inconsistent: "The recorded times do not fit together. Correct them first.",
  invalid_time: "Enter a valid date and time.",
  invalid_transition: "That status change is not possible from the current status.",
  claim_closed: "This claim is closed and cannot be sent again.",
  mail_not_configured: "E-mail is not set up on this server, so nothing can be sent.",
  forbidden: "You do not have permission to do that.",
  module_not_enabled: "Loadlane Detention is not switched on for this organization.",
  validation_failed: "Please check the values you entered.",
  encryption_not_configured:
    "This server has no encryption key (WEBHOOK_ENCRYPTION_KEY), so a provider token cannot be stored.",
  token_required: "Enter the provider token to connect.",
  vehicle_exists: "This vehicle id is already registered for that source system.",
  vehicle_archived: "This truck is archived. Restore it first.",
  invalid: "Choose a truck from the list.",
  invalid_number: "Enter numbers for the hours and the rate.",
  unavailable: "That could not be done right now. Please try again in a moment.",
  error: "That could not be done. Please check the values and try again.",
};

export function problemText(code: string | undefined): string | undefined {
  return code === undefined ? undefined : (DETENTION_PROBLEMS[code] ?? DETENTION_PROBLEMS["error"]);
}
