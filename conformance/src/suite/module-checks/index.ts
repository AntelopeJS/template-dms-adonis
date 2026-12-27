import { AUTOMATION_CHECKS } from "./automation";
import { CONSOLE_CHECKS } from "./consoles";
import { MAILING_CHECKS } from "./mailing";
import { MARKETING_CHECKS } from "./marketing";
import { MEDIA_CHECKS } from "./media";
import { SAAS_CHECKS } from "./saas";

/**
 * What each module published for the DMS does beyond its pages: a file, a mail,
 * a webhook, a visit. Saas is last: once a plan exists, a member keeps only the
 * permissions their workspace's plan includes.
 */
export const MODULE_CHECKS = [
  ...MEDIA_CHECKS,
  ...MAILING_CHECKS,
  ...MARKETING_CHECKS,
  ...AUTOMATION_CHECKS,
  ...CONSOLE_CHECKS,
  ...SAAS_CHECKS,
];
