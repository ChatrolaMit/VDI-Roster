import { ZodError } from "zod";
import { ForbiddenError, NotSignedInError } from "./permissions";
import { InvalidTimeError } from "./time";

/** A problem the user can fix (bad input, a clash, a duplicate). */
export class UserError extends Error {
  status = 400 as const;
}

export class NotFoundError extends Error {
  status = 404 as const;
  constructor(what = "Record") {
    super(`${what} not found.`);
  }
}

export class ConflictError extends Error {
  status = 409 as const;
}

function isDuplicateKey(err: unknown): err is { code: number; keyPattern?: Record<string, unknown> } {
  return typeof err === "object" && err !== null && (err as { code?: number }).code === 11000;
}

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  email: "Email",
  phone: "Phone",
  roles: "Role",
  registrationExpiry: "Registration expiry",
  usualDays: "Usual days",
  hours: "Opening hours",
  requirements: "Staff needed",
  staffId: "Person",
  start: "Start time",
  end: "End time",
  startDate: "Start date",
  endDate: "End date",
};

/** Turn any thrown error into a short message and HTTP status. */
export function describeError(err: unknown): { status: number; message: string } {
  if (err instanceof NotSignedInError) return { status: 401, message: err.message };
  if (err instanceof ForbiddenError) return { status: 403, message: err.message };
  if (err instanceof NotFoundError) return { status: 404, message: err.message };
  if (err instanceof ConflictError) return { status: 409, message: err.message };
  if (err instanceof UserError || err instanceof InvalidTimeError) {
    return { status: 400, message: err.message };
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const key = String(first?.path[0] ?? "");
    const field = FIELD_LABELS[key] ?? key;
    return { status: 400, message: field ? `${field}: ${first.message}` : (first?.message ?? "Invalid input") };
  }
  if (isDuplicateKey(err)) {
    const field = Object.keys(err.keyPattern ?? {})[0] ?? "value";
    return { status: 409, message: `That ${field} is already in use.` };
  }
  if (err instanceof Error && err.name === "ValidationError") {
    return { status: 400, message: err.message.replace(/^.*validation failed: /, "") };
  }
  console.error(err);
  return { status: 500, message: "Something went wrong. Please try again." };
}
