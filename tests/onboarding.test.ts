import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailLog, Staff, StaffOnboarding } from "@/lib/models";
import { deliverEmail } from "@/lib/mail";
import { ctaButtonHtml, renderBrandedEmail, TEST_MODE_SLOT } from "@/lib/email-template";
import { resolveAppBaseUrl } from "@/lib/url";
import {
  getOnboardingDetailForAdmin,
  getOnboardingPortalByToken,
  listOnboardingsForAdmin,
  sendOnboardingInvite,
  submitOnboardingByToken,
} from "@/lib/services/onboarding";
import { actorFor, clearDb, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe("staff onboarding workflow & security", () => {
  it("invites by email, captures encrypted onboarding fields, syncs staff record, and restricts sensitive access to admins", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", email: "admin@vicimaging.com.au", access: "admin", roles: ["Receptionist"] }));
    const worker = actorFor(await makeStaff({ name: "Existing", email: "existing@vicimaging.com.au", roles: ["Receptionist"] }));

    // 1. Non-admin cannot send onboarding invites or list onboarding records.
    await expect(sendOnboardingInvite(worker, { email: "new@vicimaging.com.au" })).rejects.toThrow(/permission/);
    await expect(listOnboardingsForAdmin(worker)).rejects.toThrow(/permission/);

    // 2. Admin sends invite using email address first -> creates pending staff + onboarding invite link.
    const invite = await sendOnboardingInvite(admin, {
      email: "meera.starter@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "casual",
      baseUrl: "https://roster.vicimaging.com.au",
    });
    expect(invite.onboardingUrl).toMatch(/^https:\/\/roster\.vicimaging\.com\.au\/onboarding\/[A-Za-z0-9_-]+$/);
    expect(await EmailLog.countDocuments({ kind: "onboarding", intendedFor: "meera.starter@vicimaging.com.au" })).toBe(1);

    const token = invite.onboardingUrl.split("/").pop()!;
    // Database stores only tokenHash, never the raw invite token.
    const rawDoc = await StaffOnboarding.findById(invite.onboardingId).lean();
    expect(rawDoc?.tokenHash).toBeTruthy();
    expect(rawDoc?.tokenHash).not.toBe(token);

    // 3. New starter opens link -> sees pre-filled email and pending status.
    const portalBefore = await getOnboardingPortalByToken(token);
    expect(portalBefore.status).toBe("pending");
    expect(portalBefore.email).toBe("meera.starter@vicimaging.com.au");

    // 4. Rejects invalid TFN / BSB before saving.
    await expect(
      submitOnboardingByToken(token, {
        fullName: "Meera Patel",
        dateOfBirth: "15/06/1998",
        phone: "0412 345 678",
        email: "meera.starter@vicimaging.com.au",
        currentAddress: "10 Station St, Carrum Downs VIC 3201",
        emergencyContactName: "Rohan Patel",
        emergencyContactRelation: "Partner",
        emergencyContactPhone: "0499 888 777",
        tfn: "123", // invalid
        superFundName: "AustralianSuper",
        superMemberNumber: "MEM99881",
        bankName: "Commonwealth Bank",
        bankAccountName: "Meera Patel",
        bsb: "063-000",
        bankAccountNumber: "12345678",
      }),
    ).rejects.toThrow(/8 or 9 digits/);

    // 5. Valid submission encrypts TFN/BSB/Account at rest and updates Staff record.
    const submitted = await submitOnboardingByToken(token, {
      fullName: "Meera Patel",
      dateOfBirth: "15/06/1998",
      phone: "0412 345 678",
      email: "meera.starter@vicimaging.com.au",
      currentAddress: "10 Station St, Carrum Downs VIC 3201",
      emergencyContactName: "Rohan Patel",
      emergencyContactRelation: "Partner",
      emergencyContactPhone: "0499 888 777",
      tfn: "123 456 789",
      superFundName: "AustralianSuper",
      superMemberNumber: "MEM99881",
      bankName: "Commonwealth Bank",
      bankAccountName: "Meera Patel",
      bsb: "063000",
      bankAccountNumber: "12345678",
      visaOrWorkRights: "Student Visa (max 2 days/wk during term)",
      usualDays: [
        { day: 1, start: "08:30", end: "17:00" },
        { day: 3, start: "09:00", end: "17:30" },
      ],
      additionalInfo: "Size M uniform",
    });

    expect(submitted.status).toBe("submitted");
    expect(submitted.usualDays).toEqual([
      { day: 1, start: "08:30", end: "17:00" },
      { day: 3, start: "09:00", end: "17:30" },
    ]);
    expect(submitted.hasTfn).toBe(true);
    expect(submitted.tfnMasked).toMatch(/789$/);
    expect(submitted.bsbMasked).toMatch(/000$/);
    expect(submitted.bankAccountMasked).toMatch(/678$/);
    // Portal response must never return raw TFN or account number.
    expect(JSON.stringify(submitted)).not.toContain("123456789");
    expect(JSON.stringify(submitted)).not.toContain("12345678");

    // Staff record synced automatically with Full Name, Phone, and available work days.
    const syncedStaff = await Staff.findById(invite.staffId).lean();
    expect(syncedStaff?.name).toBe("Meera Patel");
    expect(syncedStaff?.phone).toBe("0412 345 678");
    expect(syncedStaff?.usualDays).toEqual([
      { day: 1, start: "08:30", end: "17:00" },
      { day: 3, start: "09:00", end: "17:30" },
    ]);

    // Database ciphertext never stores plaintext TFN / bank account.
    const storedAfter = await StaffOnboarding.findById(invite.onboardingId).lean();
    expect(storedAfter?.tfnEncrypted).not.toContain("123456789");
    expect(storedAfter?.bankAccountEncrypted).not.toContain("12345678");

    // 6. Admin list shows masked values; Admin detail view decrypts exact payroll numbers; non-admin gets 403.
    const adminList = await listOnboardingsForAdmin(admin);
    expect(adminList).toHaveLength(1);
    expect(adminList[0].fullName).toBe("Meera Patel");
    expect(JSON.stringify(adminList)).not.toContain("123456789");

    await expect(getOnboardingDetailForAdmin(worker, invite.onboardingId)).rejects.toThrow(/permission/);

    const detail = await getOnboardingDetailForAdmin(admin, invite.onboardingId);
    expect(detail.tfn).toBe("123456789");
    expect(detail.bsb).toBe("063-000");
    expect(detail.bankAccountNumber).toBe("12345678");
    expect(detail.visaOrWorkRights).toBe("Student Visa (max 2 days/wk during term)");
    expect(detail.additionalInfo).toBe("Size M uniform");

    // 7. Used onboarding token no longer exposes PII or allows overwrites until Admin resends a fresh token.
    const replayView = await getOnboardingPortalByToken(token);
    expect(replayView.status).toBe("submitted");
    expect(replayView.fullName).toBe("");
    expect(replayView.dateOfBirth).toBe("");
    expect(replayView.currentAddress).toBe("");
    expect(replayView.tfnMasked).toBe("");
    expect(replayView.bsbMasked).toBe("");

    await expect(
      submitOnboardingByToken(token, {
        fullName: "Attacker",
        dateOfBirth: "01/01/1990",
        phone: "0400 000 000",
        email: "attacker@evil.example",
        currentAddress: "Evil St",
        emergencyContactName: "Attacker",
        emergencyContactPhone: "0400 000 000",
        tfn: "999999999",
        superFundName: "EvilSuper",
        bankName: "EvilBank",
        bankAccountName: "Attacker",
        bsb: "999999",
        bankAccountNumber: "99999999",
      }),
    ).rejects.toThrow(/already been submitted/);

    // Admin resends invite -> rotates token and invalidates the old token.
    const reInvite = await sendOnboardingInvite(admin, { email: "meera.starter@vicimaging.com.au" });
    const freshToken = reInvite.onboardingUrl.split("/").pop()!;
    expect(freshToken).not.toBe(token);
    await expect(getOnboardingPortalByToken(token)).rejects.toThrow(/not found/);
    expect((await getOnboardingPortalByToken(freshToken)).status).toBe("pending");
  });

  it("blocks CRLF header injection in email delivery", async () => {
    const res = await deliverEmail({
      intendedFor: "staff@example.com\r\nBcc: attacker@evil.example",
      subject: "Test\r\nX-Injected: bad",
      text: "hello",
      html: "<p>hello</p>",
    });
    expect(res.status).toBe("failed");
    expect(res.error).toMatch(/Invalid characters/);
  });

  it("ignores spoofed X-Forwarded-Host headers when APP_URL is configured or invalid characters are sent", () => {
    const prev = process.env.APP_URL;
    try {
      process.env.APP_URL = "https://roster.vicimaging.com.au";
      const spoofed = new Headers({ "x-forwarded-host": "evil.attacker.com", "x-forwarded-proto": "http" });
      expect(resolveAppBaseUrl(spoofed)).toBe("https://roster.vicimaging.com.au");

      delete process.env.APP_URL;
      const badHost = new Headers({ host: "evil.com/path?x=1", "x-forwarded-proto": "javascript" });
      expect(resolveAppBaseUrl(badHost)).toBe("http://localhost:3000");

      const cleanLocal = new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" });
      expect(resolveAppBaseUrl(cleanLocal)).toBe("http://localhost:3000");
    } finally {
      if (prev !== undefined) process.env.APP_URL = prev;
      else delete process.env.APP_URL;
    }
  });

  it("renders branded HTML emails with escaping, safe links, and clean TEST MODE slot", async () => {
    const html = renderBrandedEmail({
      category: "Roster Update",
      title: "Your <script>alert(1)</script> shifts",
      greeting: "Hi Alex,",
      bodyHtml: ctaButtonHtml("Open", "javascript:alert(1)") + ctaButtonHtml("View", "https://roster.vicimaging.com.au/roster"),
    });
    expect(html).toContain("Victoria Diagnostic Imaging");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).toContain('href="https://roster.vicimaging.com.au/roster"');
    expect(html).toContain(TEST_MODE_SLOT);

    vi.stubEnv("TEST_MODE", "true");
    vi.stubEnv("TEST_MODE_EMAIL", "owner@example.org");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      await deliverEmail({
        intendedFor: "alex@vicimaging.com.au",
        intendedName: "Alex",
        subject: "Roster",
        text: "Hi",
        html,
      });
      const sentPayload = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
      expect(sentPayload.html).toContain("TEST MODE:");
      expect(sentPayload.html).not.toContain(TEST_MODE_SLOT);
      expect(sentPayload.html).toContain("Alex &lt;alex@vicimaging.com.au&gt;");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
