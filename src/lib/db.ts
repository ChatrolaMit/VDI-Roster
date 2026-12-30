import mongoose, { type ClientSession } from "mongoose";

/**
 * One shared Mongoose connection per server process. The browser never
 * connects to the database: this module is only imported by server code.
 */

mongoose.set("strictQuery", true);
// Unknown fields are rejected rather than silently dropped.
mongoose.set("strict", "throw");

type Cache = { promise: Promise<typeof mongoose> | null; uri: string | null; dbName: string | null };
const globalCache = globalThis as unknown as { __vdiMongo?: Cache };
const cache: Cache = globalCache.__vdiMongo ?? { promise: null, uri: null, dbName: null };
globalCache.__vdiMongo = cache;

export function databaseName(): string {
  const name = process.env.MONGODB_DB;
  if (!name) throw new Error("MONGODB_DB is not set in .env.local");
  return name;
}

export async function connectDb(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB;

  if (mongoose.connection.readyState === 1) {
    // Only reconnect if env vars are explicitly set and differ (e.g. dev .env.local hot reload).
    if ((!uri || cache.uri === uri) && (!dbName || cache.dbName === dbName)) {
      return mongoose;
    }
    cache.promise = null;
    await mongoose.disconnect().catch(() => undefined);
  }
  if (!cache.promise) {
    if (!uri) throw new Error("MONGODB_URI is not set in .env.local");
    const targetDb = databaseName();
    cache.uri = uri;
    cache.dbName = targetDb;
    cache.promise = mongoose
      .connect(uri, {
        dbName: targetDb,
        autoIndex: process.env.NODE_ENV !== "production",
        serverSelectionTimeoutMS: 10_000,
      })
      .catch((err) => {
        cache.promise = null;
        cache.uri = null;
        cache.dbName = null;
        throw err;
      });
  }
  return cache.promise;
}

/** Test helper: connect to an explicit URI (in-memory server). */
export async function connectTestDb(uri: string, dbName: string) {
  cache.uri = uri;
  cache.dbName = dbName;
  cache.promise = mongoose.connect(uri, { dbName, autoIndex: true });
  return cache.promise;
}

export async function disconnectDb() {
  cache.promise = null;
  cache.uri = null;
  cache.dbName = null;
  await mongoose.disconnect();
}

/**
 * Run work inside a MongoDB transaction. The driver retries the whole callback
 * on transient errors (including write conflicts between two admins saving at
 * the same moment), so the callback must be safe to run more than once.
 */
export async function withTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  await connectDb();
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(
      async () => {
        result = await work(session);
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    );
    return result as T;
  } finally {
    await session.endSession();
  }
}
