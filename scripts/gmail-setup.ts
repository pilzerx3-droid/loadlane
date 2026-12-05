import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

// Sets up outgoing e-mail through a Gmail account (ADR 0021). Run it in a terminal on your own computer:
//   node scripts/gmail-setup.ts
// It asks for the Gmail address and an APP PASSWORD (not your normal password), writes MAIL_SMTP_URL and
// MAIL_FROM into the local .env file (which git ignores) and never prints or stores the password anywhere
// else. Create the app password at https://myaccount.google.com/apppasswords (needs 2-step verification).
// Restart the API afterwards: it reads .env when it starts.

const envPath = join(import.meta.dirname, "..", ".env");

function ask(question: string, hidden: boolean): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Do not echo what is typed.
      (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = () => {};
    }
    process.stdout.write(question);
    rl.question("", (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

const address = await ask("Gmail address: ", false);
if (!/^[^\s@]+@gmail\.com$/i.test(address)) {
  console.error("That is not a gmail.com address. Nothing was changed.");
  process.exit(1);
}
const password = (await ask("App password (16 letters, typing is hidden): ", true)).replace(
  /\s+/g,
  "",
);
if (password.length < 12) {
  console.error("An app password has 16 letters. Nothing was changed.");
  process.exit(1);
}

const url = `smtps://${encodeURIComponent(address)}:${encodeURIComponent(password)}@smtp.gmail.com:465`;
const from = `Loadlane <${address}>`;

let text = readFileSync(envPath, "utf8");
function setLine(name: string, value: string) {
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  text = pattern.test(text) ? text.replace(pattern, () => line) : `${text.trimEnd()}\n${line}\n`;
}
setLine("MAIL_SMTP_URL", url);
setLine("MAIL_FROM", from);
writeFileSync(envPath, text, "utf8");

console.log(`\nDone. E-mail now goes out through ${address}.`);
console.log("Restart the API, then test with:  node scripts/mail-test.ts <an address to send to>");
