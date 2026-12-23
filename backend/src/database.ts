import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export function database(connectionString: string) {
  const schema =
    new URL(connectionString).searchParams.get("schema") ?? "public";
  // Keep raw row locks and Prisma queries in the same schema.
  if (!/^[a-z_][a-z0-9_]*$/.test(schema))
    throw new Error("Invalid database schema");
  return new PrismaClient({
    adapter: new PrismaPg(
      { connectionString, options: "-c search_path=" + schema },
      { schema },
    ),
  });
}
