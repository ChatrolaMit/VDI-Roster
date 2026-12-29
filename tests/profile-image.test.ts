import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_STAFF_IMAGE_BYTES, validateStaffImageDataUrl } from "@/lib/image";
import { AuditLog, Shift } from "@/lib/models";
import { getOwnProfile, updateOwnProfileImage } from "@/lib/services/profile";
import { createStaff, getStaff, listStaff, updateStaff } from "@/lib/services/staff";
import { addDays, shiftInstants, todayInMelbourne } from "@/lib/time";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

// Minimal genuine 1x1 PNG bytes (89 50 4E 47 0D 0A 1A 0A ...)
const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64," +
  Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]).toString("base64");

// Minimal JPEG header bytes (FF D8 FF E0 ...)
const SAMPLE_JPEG_DATA_URL =
  "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]).toString("base64");

// Minimal WebP header bytes ("RIFF" + size + "WEBP")
const SAMPLE_WEBP_DATA_URL =
  "data:image/webp;base64," +
  Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0x00, 0x00, 0x00]), Buffer.from("WEBP"), Buffer.from("VP8 ")]).toString("base64");

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe("validateStaffImageDataUrl", () => {
  it("accepts empty strings and genuine PNG, JPEG, and WebP data URLs", () => {
    expect(validateStaffImageDataUrl("")).toBe("");
    expect(validateStaffImageDataUrl("   ")).toBe("");
    expect(validateStaffImageDataUrl(SAMPLE_PNG_DATA_URL)).toBe(SAMPLE_PNG_DATA_URL);
    expect(validateStaffImageDataUrl(SAMPLE_JPEG_DATA_URL)).toBe(SAMPLE_JPEG_DATA_URL);
    expect(validateStaffImageDataUrl(SAMPLE_WEBP_DATA_URL)).toBe(SAMPLE_WEBP_DATA_URL);
  });

  it("rejects SVG XSS payloads, external URLs, spoofed magic bytes, and oversized payloads", () => {
    const svg = "data:image/svg+xml;base64," + Buffer.from("<svg onload=alert(1)></svg>").toString("base64");
    expect(() => validateStaffImageDataUrl(svg)).toThrow(/PNG, JPEG, or WebP/);
    expect(() => validateStaffImageDataUrl("https://evil.example/avatar.png")).toThrow(/PNG, JPEG, or WebP/);
    expect(() => validateStaffImageDataUrl("javascript:alert(1)")).toThrow(/PNG, JPEG, or WebP/);

    // PNG bytes claiming to be JPEG
    const spoofed = SAMPLE_PNG_DATA_URL.replace("data:image/png;", "data:image/jpeg;");
    expect(() => validateStaffImageDataUrl(spoofed)).toThrow(/not a valid/);

    // Exceeds MAX_STAFF_IMAGE_BYTES
    const huge = Buffer.alloc(MAX_STAFF_IMAGE_BYTES + 100, 0);
    huge[0] = 0xff;
    huge[1] = 0xd8;
    huge[2] = 0xff;
    expect(() => validateStaffImageDataUrl(`data:image/jpeg;base64,${huge.toString("base64")}`)).toThrow(/too large/);
  });
});

describe("staff image management & signed-in user profile", () => {
  it("stores validated staff images and keeps audit logs compact", async () => {
    const adminDoc = await makeStaff({ name: "Admin", access: "admin" });
    const admin = actorFor(adminDoc);
    const site = await makeSite({ name: "Carrum Downs", address: "100 Main St" });

    const newId = await createStaff(admin, {
      name: "Samira Patel",
      email: "samira@example.com",
      phone: "0412 345 678",
      image: SAMPLE_PNG_DATA_URL,
      roles: ["Receptionist"],
      access: "staff",
      siteIds: [String(site._id)],
    });

    const loaded = await getStaff(admin, newId);
    expect(loaded.image).toBe(SAMPLE_PNG_DATA_URL);

    const listed = await listStaff(admin, { q: "Samira" });
    expect(listed).toHaveLength(1);
    expect(listed[0].image).toBe(SAMPLE_PNG_DATA_URL);

    await updateStaff(admin, newId, {
      name: "Samira Patel",
      email: "samira@example.com",
      phone: "0412 345 678",
      image: SAMPLE_JPEG_DATA_URL,
      roles: ["Receptionist"],
      access: "staff",
      siteIds: [String(site._id)],
    });
    expect((await getStaff(admin, newId)).image).toBe(SAMPLE_JPEG_DATA_URL);

    const auditEntry = await AuditLog.findOne({ entityId: newId, action: "update" }).lean();
    expect((auditEntry?.after as { image?: string } | undefined)?.image).toBe("[image]");
  });

  it("lets every signed-in role (staff, site manager, admin) view their profile and update only their own photo", async () => {
    const clinic = await makeSite({ name: "Carrum Downs", address: "50 Hall Rd" });
    const tomorrow = addDays(todayInMelbourne(), 1);
    const yesterday = addDays(todayInMelbourne(), -1);

    const staffDoc = await makeStaff({
      name: "Neha Sharma",
      email: "neha@example.com",
      phone: "0400 111 222",
      roles: ["Receptionist"],
      access: "staff",
      siteIds: [clinic._id],
      employmentType: "part_time",
      usualDays: [{ day: 1, start: "08:30", end: "17:00" }],
    });
    const managerDoc = await makeStaff({
      name: "Ben Taylor",
      email: "ben@example.com",
      roles: ["Radiographer"],
      access: "site_manager",
      managedSiteIds: [clinic._id],
    });
    const adminDoc = await makeStaff({
      name: "Admin User",
      email: "admin@example.com",
      roles: ["Sonographer"],
      access: "admin",
    });

    const pubRoster = await makeRoster({ status: "published", startDate: yesterday });
    const draftRoster = await makeRoster({ status: "draft", startDate: tomorrow });
    const tFuture = shiftInstants(tomorrow, "08:30", "17:00");
    const tPast = shiftInstants(yesterday, "08:30", "17:00");

    await Shift.create([
      {
        rosterId: pubRoster._id,
        siteId: clinic._id,
        role: "Receptionist",
        staffId: staffDoc._id,
        status: "filled",
        localDate: tomorrow,
        start: tFuture.start,
        end: tFuture.end,
        note: "Opening desk",
      },
      {
        rosterId: pubRoster._id,
        siteId: clinic._id,
        role: "Receptionist",
        staffId: staffDoc._id,
        status: "filled",
        localDate: yesterday,
        start: tPast.start,
        end: tPast.end,
      },
      {
        rosterId: draftRoster._id,
        siteId: clinic._id,
        role: "Receptionist",
        staffId: staffDoc._id,
        status: "filled",
        localDate: tomorrow,
        start: tFuture.start,
        end: tFuture.end,
      },
    ]);

    for (const doc of [staffDoc, managerDoc, adminDoc]) {
      const actor = actorFor(doc);
      const profile = await getOwnProfile(actor);
      expect(profile.name).toBe(doc.name);
      expect(profile.email).toBe(doc.email);
      expect(profile.roles).toEqual(doc.roles);

      const savedImg = await updateOwnProfileImage(actor, SAMPLE_WEBP_DATA_URL);
      expect(savedImg).toBe(SAMPLE_WEBP_DATA_URL);
      expect((await getOwnProfile(actor)).image).toBe(SAMPLE_WEBP_DATA_URL);
    }

    const staffProfile = await getOwnProfile(actorFor(staffDoc));
    expect(staffProfile.assignedSites.map((s) => s.name)).toEqual(["Carrum Downs"]);
    expect(staffProfile.usualDays).toEqual([{ day: 1, start: "08:30", end: "17:00" }]);
    // Only future published shifts appear (past shift and draft shift excluded).
    expect(staffProfile.upcomingShifts).toHaveLength(1);
    expect(staffProfile.upcomingShifts[0]).toMatchObject({
      localDate: tomorrow,
      siteName: "Carrum Downs",
      role: "Receptionist",
      start: "08:30",
      end: "17:00",
      note: "Opening desk",
    });

    // Clearing photo works cleanly
    expect(await updateOwnProfileImage(actorFor(staffDoc), "")).toBe("");
    expect((await getOwnProfile(actorFor(staffDoc))).image).toBe("");
  });
});
