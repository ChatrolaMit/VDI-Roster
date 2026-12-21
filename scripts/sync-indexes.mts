/**
 * Create/update the database indexes (unique emails, one calendar record per
 * shift, one email per person per roster version, …). Safe to run any time.
 *   npm run db:indexes
 */
import { connectDb, databaseName, disconnectDb } from "../src/lib/db";
import { ALL_MODELS } from "../src/lib/models";

await connectDb();
console.log(`Database: ${databaseName()}`);
for (const m of ALL_MODELS) {
  await m.createCollection().catch(() => undefined);
  const dropped = await m.syncIndexes();
  console.log(`✓ ${m.collection.collectionName}${dropped.length ? ` (removed old: ${dropped.join(", ")})` : ""}`);
}
await disconnectDb();
