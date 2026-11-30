// Public surface of the detention module. Other modules import only from here.
export { DetentionModule } from "./detention.module.ts";
export { DETENTION_NOTICE_SERVICE, DETENTION_SERVICE } from "./tokens.ts";
export type { DetentionNoticeService } from "./detention-notice-service.ts";
export type { DetentionService } from "./detention-service.ts";
