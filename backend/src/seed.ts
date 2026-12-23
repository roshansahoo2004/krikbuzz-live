import { readConfig } from "./config.js";
import { database } from "./database.js";
import { registration, hashPassword } from "./auth.js";

async function seed() {
  const config = readConfig();
  const parsed = registration.safeParse({
    email: process.env.ADMIN_EMAIL,
    name: process.env.ADMIN_NAME,
    password: process.env.ADMIN_PASSWORD,
  });
  if (!parsed.success || parsed.data.password.length < 16) throw new Error();
  const { email, name, password } = parsed.data;
  const db = database(config.DATABASE_URL);
  try {
    await db.user.create({
      data: {
        email,
        name,
        passwordHash: await hashPassword(password),
        role: "ADMIN",
      },
      select: { id: true },
    });
    console.log("Admin created");
  } finally {
    await db.$disconnect();
  }
}
seed().catch(() => {
  console.error(
    "Admin creation failed. Verify seed values, database connection and that the email is unused.",
  );
  process.exitCode = 1;
});
