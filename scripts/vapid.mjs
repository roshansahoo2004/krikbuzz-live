import { generateVAPIDKeys } from "web-push";
import { writeFileSync } from "node:fs";
import process from "node:process";
import console from "node:console";
const subject = process.argv[2];
if (!/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject))
  throw Error("Provide a mailto: contact");
const keys = generateVAPIDKeys();
writeFileSync(
  "backend/.env.vapid",
  "VAPID_PUBLIC_KEY=" +
    keys.publicKey +
    "\nVAPID_PRIVATE_KEY=" +
    keys.privateKey +
    "\nVAPID_SUBJECT=" +
    subject +
    "\n",
  { flag: "wx", mode: 0o600 },
);
console.log(
  "Created ignored backend/.env.vapid. Keep it private and use the same file on each server.",
);
