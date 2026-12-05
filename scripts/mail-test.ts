import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// Sends one test e-mail with the mail settings from .env, so you can check them without the web app:
//   node scripts/mail-test.ts someone@example.com
// It prints the outcome only, never the settings or the password.

const root = join(import.meta.dirname, "..");
const target = process.argv[2] ?? "";
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
  console.error(
    "Give the address to send to, for example: node scripts/mail-test.ts me@example.com",
  );
  process.exit(1);
}

function setting(name: string): string | undefined {
  const match = new RegExp(`^${name}=(.*)$`, "m").exec(readFileSync(join(root, ".env"), "utf8"));
  return match?.[1]?.trim() || undefined;
}
const url = setting("MAIL_SMTP_URL");
const from = setting("MAIL_FROM");
if (!url || !from) {
  console.error("MAIL_SMTP_URL or MAIL_FROM is missing in .env.");
  process.exit(1);
}

const require = createRequire(join(root, "apps", "api", "package.json"));
// The mail library lives in apps/api; only the two calls used here are described.
interface MailTransport {
  verify(): Promise<unknown>;
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
  }): Promise<{ messageId: unknown }>;
}
const nodemailer = require("nodemailer") as { createTransport(url: string): MailTransport };
const transport = nodemailer.createTransport(url);
try {
  await transport.verify();
  const info = await transport.sendMail({
    from,
    to: target,
    subject: "Loadlane test e-mail",
    text: "This is a test from Loadlane. If you can read it, outgoing e-mail works.",
  });
  console.log(
    `Sent. The mail server accepted it (id ${String(info.messageId)}). Check the inbox and the spam folder of ${target}.`,
  );
} catch (error) {
  const code = (error as { code?: string; responseCode?: number }).code ?? "unknown";
  const response = (error as { responseCode?: number }).responseCode;
  console.error(`The mail server refused it (${code}${response ? `, ${response}` : ""}).`);
  if (response === 535) console.error("Sign-in failed: check the address and use an app password.");
  process.exit(1);
}
