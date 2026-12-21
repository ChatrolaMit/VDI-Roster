# VDI Roster

Staff roster website for Victoria Diagnostic Imaging. It replaces the roster
spreadsheets, and the website is the master copy. No patient information is
stored.

**Setup:** see [docs/SETUP.md](docs/SETUP.md).

## Stack

Next.js 16 (App Router, Cache Components), TypeScript and Tailwind CSS 4, with
MongoDB Atlas (Sydney) through Mongoose using strict schemas. Sign-in is Google
via Auth.js v5. Tests run on Vitest against an in-memory MongoDB replica set.

## How access is enforced

MongoDB has no per-user security, so **every** read and write goes through the
server:

- `src/lib/permissions.ts` is the single place that decides who may do what. It
  also trims each response down to what the role may see. For example, only
  admins ever receive phone numbers.
- `src/lib/services/*` is the only code that touches the database. Each function
  calls the permissions module first.
- Pages, server actions and `src/app/api/*` routes all go through the services.
  The browser never connects to the database.
- `src/lib/session.ts` reloads the signed-in person's staff record on every
  request, so deactivating someone takes effect immediately.

## Data rules

- Times are stored in UTC. Each shift also stores its Melbourne date
  (`localDate`). See `src/lib/time.ts` for the daylight saving handling.
- Bookings run inside transactions. A per-person lock (`bookingVersion`) means two
  admins saving at the same moment cannot double book anyone.
- Imports never guess times and never merge similar names. Anything unclear goes to
  **Needs review**.

## Commands

```
npm run db:local   # local MongoDB replica set (port 27027)
npm run seed       # admin + sites + data/roster-seed.csv  (--reset to wipe dev db)
npm run dev        # website on http://localhost:3000
npm test           # automated tests
npm run backup     # JSON backup of every collection
```
