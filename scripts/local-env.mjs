import { URL } from "node:url";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const target = new URL("../backend/.env", import.meta.url);
let settings = readFileSync(new URL(target.href + ".example"), "utf8");
for (const key of ["POSTGRES_PASSWORD", "REDIS_PASSWORD", "JWT_SECRET"]) {
  const value = randomBytes(32).toString("hex");
  settings = settings
    .replace(key + "=", key + "=" + value)
    .replace("REPLACE_" + key, value);
}
writeFileSync(target, settings, { flag: "wx", mode: 0o600 });
