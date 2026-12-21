import { NextResponse, connection } from "next/server";
import { describeError } from "./errors";

/** Wrap an API handler: every error becomes a JSON response with the right status. */
export async function apiResponse<T>(work: () => Promise<T>) {
  // API answers are always per-request; this must run outside the try/catch
  // so Next.js can see it during the build.
  await connection();
  try {
    return NextResponse.json(await work());
  } catch (err) {
    const { status, message } = describeError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
