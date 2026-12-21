/**
 * Runs a MongoDB replica set on THIS computer for development (port 27027,
 * data kept in .local-db/). Transactions need a replica set, like Atlas.
 * Leave it running in its own terminal:  npm run db:local
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MongoBinary } from "mongodb-memory-server";
import { MongoClient } from "mongodb";

const PORT = 27027;
const dbPath = path.resolve(".local-db");
fs.mkdirSync(dbPath, { recursive: true });

const bin = await MongoBinary.getPath();
const child = spawn(bin, ["--replSet", "rs0", "--dbpath", dbPath, "--port", String(PORT), "--bind_ip", "127.0.0.1"], {
  stdio: ["ignore", "ignore", "inherit"],
});
child.on("exit", (code) => {
  console.log(`MongoDB stopped (code ${code}).`);
  process.exit(code ?? 0);
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill("SIGINT"));

// Wait for it, then initiate the replica set the first time only.
const client = new MongoClient(`mongodb://127.0.0.1:${PORT}/?directConnection=true`);
for (let i = 0; ; i++) {
  try {
    await client.connect();
    break;
  } catch (e) {
    if (i > 60) throw e;
    await new Promise((r) => setTimeout(r, 500));
  }
}
const admin = client.db("admin");
try {
  await admin.command({ replSetGetStatus: 1 });
} catch {
  await admin.command({ replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: `127.0.0.1:${PORT}` }] } });
}
for (let i = 0; i < 60; i++) {
  const hello = await admin.command({ hello: 1 });
  if (hello.isWritablePrimary) break;
  await new Promise((r) => setTimeout(r, 500));
}
await client.close();
console.log(`Local MongoDB is ready on port ${PORT}. Press Ctrl+C to stop.`);
