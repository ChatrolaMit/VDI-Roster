# VDI Roster: setup guide

This guide is written for someone who is not a developer. Do the parts in order.
Each step says exactly what to click or type. Where a screen in Google or MongoDB
looks a little different from the description, look for the same words nearby:
both companies move their menus from time to time.

**Golden rule:** every password, key and connection string goes in the file
`.env.local` in the project folder, and nowhere else. Never email it, paste it in
chat, or upload it. The project is set up so git will not save it.

---

## Part 0: Run the website on your own computer (preview)

You need **Node.js 20.19 or newer** (check with `node -v` in a terminal).

1. Open a terminal in the project folder.
2. Install everything (once): `npm install`
3. If there is no `.env.local` file yet, copy the example: `cp .env.example .env.local`.
   Then open `.env.local` and fill in:
   - `AUTH_SECRET`: run `npx auth secret` and it fills this in for you.
   - `ADMIN_EMAIL`: your Google email address. This becomes the first admin.
   - `TEST_MODE_EMAIL`: the same address. While test mode is on, every email goes here.
4. Start the practice database. Leave this terminal open:
   `npm run db:local`
5. In a **second** terminal, load the sites and the roster file (once):
   `npm run seed`
   (To start again from scratch on your computer: `npm run seed -- --reset`. This
   refuses to run against the live database.)
6. Start the website: `npm run dev`, then open http://localhost:3000
7. Until Google sign-in is set up (Part 2), use the **Preview sign-in** box with your
   `ADMIN_EMAIL`. To see what a staff member sees, enter a staff email such as
   `rasha@example.com`. The preview box only exists on your computer. It is switched
   off automatically on the live website.

---

## Part 1: MongoDB Atlas (the live database, Sydney)

You only need this when you are ready to move off your computer. The free tier is
fine to start with.

### 1.1 Create the database

1. Go to https://www.mongodb.com/cloud/atlas/register and sign up. Use the company
   Google account so the business owns it.
2. When asked to create a cluster, choose:
   - Plan: **Free (M0)**
   - Provider: **AWS**
   - Region: **Sydney (ap-southeast-2)**
   - Name: `vdi-roster`
3. Click **Create Deployment**. If Atlas offers to create a database user straight
   away, close that box. We will make a user with limited permissions in 1.2 instead.

### 1.2 A database user with limited permissions

The website gets its own login that can only read and write the roster databases.
It cannot delete the cluster, add users or touch anything else.

1. In the left menu, open **Security → Database Access** (newer screens call it
   **Database & Network Access**, then the **Database Users** tab).
2. Click **Add New Database User**.
3. Authentication method: **Password**. Username: `vdi_app`.
   Click **Autogenerate Secure Password** and **copy the password** somewhere safe
   for the next few minutes.
4. Under **Database User Privileges**, do **not** pick "Atlas admin". Choose
   **Add Specific Privilege** (or "Specific Privileges") and add two rows:
   - Role `readWrite`, Database `vdi_roster_live`
   - Role `readWrite`, Database `vdi_roster_test`
5. Click **Add User**.

### 1.3 Network access (who may connect)

1. Open **Security → Network Access** (or the **IP Access List** tab).
2. Click **Add IP Address → Add Current IP Address**, then **Confirm**. This lets
   your computer in.
3. When the website goes live on Vercel (Phase 3), Vercel's servers do not have fixed
   addresses. At that point you will add `0.0.0.0/0` ("allow access from anywhere").
   That is safe **only** because the `vdi_app` password is long and random and the
   user can only reach the two roster databases. Do not add it before then.

### 1.4 Connect the website to Atlas

1. Go to **Database → Clusters**, click **Connect** on `vdi-roster`, choose
   **Drivers**, and copy the connection string. It looks like
   `mongodb+srv://vdi_app:<db_password>@vdi-roster.xxxxx.mongodb.net/?retryWrites=true&w=majority&appName=vdi-roster`
2. Replace `<db_password>` with the password from 1.2.
3. In `.env.local`, set:
   ```
   MONGODB_URI=<the string from step 2>
   MONGODB_DB=vdi_roster_live
   ```
   Use `vdi_roster_test` instead if you want to practise on Atlas first. The
   automated tests never touch either: they make their own throwaway database.
4. Run `npm run seed` once to create the admin, sites and indexes on Atlas.

### 1.5 Backups

The **free tier has no automatic backups.** Until you upgrade:

- Run `npm run backup` at least weekly, and before any big change. It saves every
  collection to a dated folder inside `backups/`. Copy that folder to the company
  Google Drive.
- When the roster becomes business-critical, upgrade the cluster to **Flex**
  (a small monthly fee, with daily automatic snapshots) or **M10** (continuous
  backups, which let you restore to any minute). Go to **Database → Clusters → … →
  Edit Configuration**. Once that is on, also check **Backup** in the left menu.

---

## Part 2: Google sign-in (Google Cloud)

This lets staff sign in with Google. Only people on the staff list whose status is
**Active** get in. Everyone else sees "That Google account is not on the active
staff list".

Do this while signed in to the **company Google account**.

1. Go to https://console.cloud.google.com. At the top, click the project picker,
   then **New Project**. Name it `VDI Roster` and click **Create**. Make sure it is
   selected at the top before you carry on.
2. In the search bar, type **Google Auth Platform** and open it. Click **Get started**.
   - App name: `VDI Roster`
   - User support email: the company account
   - Audience: **External**
   - Contact email: the company account
   - Agree to the policy, then click **Create**.
3. Open **Audience**. Under *Publishing status*, click **Publish app** and confirm,
   so it says **In production**.
   This matters: in "Testing" mode only named test users can sign in, and sign-ins
   expire after 7 days. Sign-in only asks for name and email, so Google does not
   need to review the app.
4. Open **Clients → Create client**.
   - Application type: **Web application**
   - Name: `VDI Roster website`
   - **Authorised JavaScript origins:** add `http://localhost:3000`
   - **Authorised redirect URIs:** add `http://localhost:3000/api/auth/callback/google`
   - Click **Create**.
5. A box shows a **Client ID** and a **Client secret**. Put them in `.env.local`:
   ```
   AUTH_GOOGLE_ID=<Client ID>
   AUTH_GOOGLE_SECRET=<Client secret>
   ```
6. Restart the website (`Ctrl+C`, then `npm run dev`). The **Sign in with Google**
   button now works.
7. When the live web address exists (Phase 3), come back to this client and add the
   live address to both lists in step 4, for example
   `https://roster.example.com.au` and `https://roster.example.com.au/api/auth/callback/google`.

**Staff emails:** each person's email on the Staff page must be the address of a
Google account. Staff without Gmail can create a free Google account using their
existing email address (on the Google sign-up page choose "Use your existing email").
Until you enter real emails, staff have made-up `@example.com` addresses and cannot
sign in. That is intentional.

---

## Part 3: Google Calendar and email (test mode)

The website puts published shifts into Google Calendar and emails staff from the
**company Google account**. **Test mode** stays on until you switch it off yourself
(Part 4). While it is on:

- events go into one calendar called **VDI Roster – TEST**, with nobody invited
- every email goes to `TEST_MODE_EMAIL` (you), with the real recipient's name in the subject
- real staff are never contacted

Do steps 1–3 in Google Cloud while signed in to the **company Google account**, in the
same `VDI Roster` project as Part 2.

1. **Turn on the two Google services.** In the search bar at the top, type
   **Google Calendar API**, open it and click **Enable**. Do the same for **Gmail API**.
2. **Allow the redirect for the connect step.** Open **Google Auth Platform → Clients**,
   click `VDI Roster website`, and under **Authorised redirect URIs** click **Add URI**
   and enter exactly:
   ```
   http://localhost:53682/oauth2callback
   ```
   Click **Save**. (Keep the sign-in address from Part 2 as well.)
3. **Check the publishing status.** Under **Audience** it must say **In production**
   (Part 2, step 3). If it says *Testing*, the calendar connection stops working after
   7 days.
4. **Check `.env.local`** has your own address for test emails, and test mode on:
   ```
   TEST_MODE=true
   TEST_MODE_EMAIL=you@yourdomain.com.au
   ```
5. **Connect the account.** In the project folder run:
   ```
   npm run google:connect
   ```
   A browser opens. Choose the **company Google account**. Google will say
   *"Google hasn't verified this app"*. That is expected, because this is your own
   private app. Click **Advanced**, then **Go to VDI Roster (unsafe)**, tick both
   boxes (Calendar and Gmail), and click **Continue**.

   The page says **Connected** and the terminal shows `✓ Connected as …`. Check that
   it is the company account. The command saved two lines in `.env.local`
   (`GOOGLE_REFRESH_TOKEN` and `GOOGLE_TEST_CALENDAR_ID`) and created the
   **VDI Roster – TEST** calendar. Never share or commit those lines.
6. **Update the database indexes** (these stop duplicate calendar records and emails):
   ```
   npm run db:indexes
   ```
7. **Restart the website** (`Ctrl+C`, then `npm run dev`).
8. **Try it.**
   - Check, approve and publish a roster. The message says calendar and emails are
     being sent in TEST MODE.
   - Open **Calendar & email** in the menu. Each published roster shows
     *Up to date*, and the email log lists one email per person, delivered to you.
   - Open Google Calendar as the company account: the shifts appear in
     **VDI Roster – TEST**.
   - Your inbox has one email per person, each showing only that person's shifts.
   - Edit a shift, then **Publish changes**. Only the people affected get an email,
     showing before and now, and the same calendar event moves. Nothing is duplicated.
   - Change an event directly in Google Calendar, then click **Check Google for changes**.
     It is listed under *Changed directly in Google*, and is not overwritten until you
     choose **Put website version back**.

**If something fails** (for example no internet), it is listed under *Failed, will
retry* on the Calendar & email page. Click **Sync again** at any time; it never creates
duplicates. Emails that did not go out appear under *Staff emails not finished* with
a **Send them now** button.

**Email limit:** a free Gmail account can send about 500 emails a day, which is plenty
for one publish a week. If you ever need more, the website can use Resend instead
(`EMAIL_PROVIDER=resend` and `RESEND_API_KEY` in `.env.local`).

---

## Part 4: Going live (turning test mode off)

Only when you are happy with test mode:

1. On the **Staff** page, replace every made-up `@example.com` address with the real
   one. People still marked as placeholders are never invited or emailed.
2. In `.env.local`, change `TEST_MODE=true` to `TEST_MODE=false`, then restart.
   The yellow TEST MODE bar disappears.
3. On **Calendar & email**, click **Sync again**. The website creates one calendar per
   site (*VDI Roster – Rowville*, …), moves published shifts there from the test
   calendar, and invites each staff member to their own shifts. Google's own invitation
   emails stay off: staff hear from the website's email instead.
4. Emails already handled in test mode are not sent again. Staff receive emails from
   the next publish onwards.

To go back to test mode at any time, set `TEST_MODE=true` and restart.

---

## Everyday commands

| What | Command |
|---|---|
| Start the practice database | `npm run db:local` |
| Start the website | `npm run dev` |
| Run the automated tests | `npm test` |
| Back up the database | `npm run backup` |
| Connect the company Google account | `npm run google:connect` |
| Update database indexes (after an upgrade) | `npm run db:indexes` |
