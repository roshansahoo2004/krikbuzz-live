import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { Prisma } from "./generated/prisma/client.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryMs = 0,
  ) {
    super(message);
  }
}
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) {
    if (err.retryMs > 0)
      res.set("Retry-After", String(Math.ceil(err.retryMs / 1000)));
    return res.status(err.status).json({ error: err.message });
  }
  if (err instanceof ZodError)
    return res.status(400).json({
      error: "Invalid request",
      fields: err.issues.map((issue) => issue.path.join(".") || "body"),
    });
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002" &&
    err.meta?.modelName === "User"
  )
    return res.status(409).json({ error: "Email already registered" });
  if (err?.type === "entity.parse.failed")
    return res.status(400).json({ error: "Invalid JSON" });
  if (err?.type === "entity.too.large")
    return res.status(413).json({ error: "Request too large" });
  if (err?.status === 415)
    return res.status(415).json({ error: "Unsupported encoding" });
  console.error(
    "Request failed",
    err instanceof Error ? err.name : "Unknown error",
  );
  res.status(500).json({ error: "Internal server error" });
};
