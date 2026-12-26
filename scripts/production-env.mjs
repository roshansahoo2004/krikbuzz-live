// Run on the destination host. Exclusive creation avoids secret rotation on retries.
import process from "node:process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { generateVAPIDKeys } from "web-push";
const [, , host, contact] = process.argv;
if (
  !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/.test(host ?? "") ||
  !/^mailto:[\w.+-]+@[\w.-]+\.[a-z]+$/i.test(contact ?? "")
)
  throw Error("Supply a lowercase DNS hostname and mailto contact");
const vapid = generateVAPIDKeys();
const secret = () => randomBytes(48).toString("base64url");
const config = {
  SITE_HOST: host,
  POSTGRES_PASSWORD: secret(),
  API_DB_PASSWORD: secret(),
  REDIS_PASSWORD: secret(),
  JWT_SECRET: secret(),
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
  VAPID_SUBJECT: contact,
  AI_ENABLED: "false",
  AI_FREE_ONLY: "true",
};
writeFileSync(
  ".env.production",
  Object.entries(config)
    .map(([k, v]) => k + "=" + v + "\n")
    .join(""),
  { flag: "wx", mode: 0o600 },
);
