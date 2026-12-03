// Public surface of the notifications module. Other modules import only from here.
export { NotificationsModule } from "./notifications.module.ts";
export { ALERT_MAIL_SERVICE, MAIL_SERVICE } from "./tokens.ts";
export type { MailService, MailOutcome, MailKind } from "./mail-service.ts";
export type { AlertMailRun, AlertMailService } from "./alert-mail-service.ts";
export {
  quoteMail,
  spotAwardMail,
  spotBidReceivedMail,
  spotInvitationMail,
  trackingLinkMail,
  usDate,
} from "./mail-templates.ts";
