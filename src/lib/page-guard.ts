import "server-only";
import { forbidden, notFound } from "next/navigation";
import { NotFoundError } from "./errors";
import { ForbiddenError } from "./permissions";

/** In pages: turn permission and not-found errors into proper 403/404 pages. */
export async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ForbiddenError) forbidden();
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
}
