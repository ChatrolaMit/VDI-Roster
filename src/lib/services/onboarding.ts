import { randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { EMPLOYMENT_TYPES, JOB_ROLES } from "../constants";
import { decryptSecret, encryptSecret, maskTail, sha256Hex } from "../crypto";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { validateStaffImageDataUrl } from "../image";
import { deliverEmail, emailMode, escapeHtml, type DeliveryStatus } from "../mail";
import { ctaButtonHtml, infoCalloutHtml, renderBrandedEmail } from "../email-template";
import { EmailLog, Staff, StaffOnboarding } from "../models";
import { assert, can, SYSTEM_ACTOR, type Actor } from "../permissions";
import { formatDate, isHHMM, parseAnyDate, todayInMelbourne } from "../time";
import { audit } from "./audit";
import { hasClinicalRole } from "./availability";

const INVITE_TTL_DAYS = 14;

export const onboardingInviteInput = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  name: z.string().trim().max(120).optional().default(""),
  roles: z.array(z.enum(JOB_ROLES)).min(1).optional().default(["Receptionist"]),
  employmentType: z.enum(EMPLOYMENT_TYPES).nullable().optional().default(null),
  baseUrl: z.string().trim().optional(),
});

const optionalDate = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (!v) return null;
    try {
      return parseAnyDate(v);
    } catch {
      ctx.addIssue({ code: "custom", message: "Use DD/MM/YYYY" });
      return z.NEVER;
    }
  });

const requiredDate = z
  .string()
  .trim()
  .min(1, "Date of birth is required")
  .transform((v, ctx) => {
    try {
      return parseAnyDate(v);
    } catch {
      ctx.addIssue({ code: "custom", message: "Use DD/MM/YYYY for Date of Birth" });
      return z.NEVER;
    }
  })
  .refine((iso) => iso < todayInMelbourne(), "Date of birth must be in the past");

export const onboardingSubmitSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  dateOfBirth: requiredDate,
  phone: z.string().trim().min(6, "Phone number is required").max(40),
  image: z
    .string()
    .optional()
    .default("")
    .transform((v) => validateStaffImageDataUrl(v)),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  currentAddress: z.string().trim().min(5, "Current address is required").max(300),
  emergencyContactName: z.string().trim().min(2, "Emergency contact name is required").max(120),
  emergencyContactRelation: z.string().trim().max(60).optional().default(""),
  emergencyContactPhone: z.string().trim().min(6, "Emergency contact phone is required").max(40),
  tfn: z.string().trim().optional().default(""),
  superFundName: z.string().trim().min(2, "Superannuation fund name is required").max(120),
  superMemberNumber: z.string().trim().max(80).optional().default(""),
  bankName: z.string().trim().min(2, "Bank name is required").max(100),
  bankAccountName: z.string().trim().min(2, "Bank account name is required").max(120),
  bsb: z.string().trim().optional().default(""),
  bankAccountNumber: z.string().trim().optional().default(""),
  visaOrWorkRights: z.string().trim().max(200).optional().default(""),
  usualDays: z
    .array(
      z.object({
        day: z.number().int().min(1).max(7),
        start: z.string().refine(isHHMM, "Use HH:mm"),
        end: z.string().refine(isHHMM, "Use HH:mm"),
      }),
    )
    .optional()
    .default([])
    .superRefine((days, ctx) => {
      const seen = new Set<number>();
      for (const d of days) {
        if (seen.has(d.day)) ctx.addIssue({ code: "custom", message: "Duplicate day selected" });
        seen.add(d.day);
        if (d.end <= d.start) {
          ctx.addIssue({ code: "custom", message: "End time must be after start time" });
        }
      }
    }),
  registrationNumber: z.string().trim().max(40).optional().default(""),
  registrationExpiry: optionalDate.optional().default(""),
  additionalInfo: z.string().trim().max(1000).optional().default(""),
});

export type OnboardingSubmitInput = z.input<typeof onboardingSubmitSchema>;

export type OnboardingPortalView = {
  status: "pending" | "submitted";
  email: string;
  roles: string[];
  isClinical: boolean;
  fullName: string;
  dateOfBirth: string;
  phone: string;
  image: string;
  currentAddress: string;
  emergencyContactName: string;
  emergencyContactRelation: string;
  emergencyContactPhone: string;
  hasTfn: boolean;
  tfnMasked: string;
  superFundName: string;
  superMemberNumber: string;
  bankName: string;
  bankAccountName: string;
  hasBankDetails: boolean;
  bsbMasked: string;
  bankAccountMasked: string;
  visaOrWorkRights: string;
  usualDays: { day: number; start: string; end: string }[];
  registrationNumber: string;
  registrationExpiry: string;
  additionalInfo: string;
  submittedAt: string | null;
};

export const adminOnboardingUpdateSchema = z.object({
  fullName: z.string().trim().max(120).optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address")
    .optional(),
  dateOfBirth: optionalDate.optional(),
  phone: z.string().trim().max(40).optional(),
  currentAddress: z.string().trim().max(300).optional(),
  emergencyContactName: z.string().trim().max(120).optional(),
  emergencyContactRelation: z.string().trim().max(60).optional(),
  emergencyContactPhone: z.string().trim().max(40).optional(),
  tfn: z.string().trim().optional(),
  superFundName: z.string().trim().max(120).optional(),
  superMemberNumber: z.string().trim().max(80).optional(),
  bankName: z.string().trim().max(100).optional(),
  bankAccountName: z.string().trim().max(120).optional(),
  bsb: z.string().trim().optional(),
  bankAccountNumber: z.string().trim().optional(),
  visaOrWorkRights: z.string().trim().max(200).optional(),
  registrationNumber: z.string().trim().max(40).optional(),
  registrationExpiry: optionalDate.optional(),
  additionalInfo: z.string().trim().max(1000).optional(),
  status: z.enum(["pending", "submitted"]).optional(),
  usualDays: z
    .array(
      z.object({
        day: z.number().int().min(1).max(7),
        start: z.string().refine(isHHMM, "Use HH:mm"),
        end: z.string().refine(isHHMM, "Use HH:mm"),
      }),
    )
    .optional()
    .superRefine((days, ctx) => {
      if (!days) return;
      const seen = new Set<number>();
      for (const d of days) {
        if (seen.has(d.day)) ctx.addIssue({ code: "custom", message: "Duplicate day selected" });
        seen.add(d.day);
        if (d.end <= d.start) {
          ctx.addIssue({ code: "custom", message: "End time must be after start time" });
        }
      }
    }),
});

export type AdminOnboardingUpdateInput = z.input<typeof adminOnboardingUpdateSchema>;

export type OnboardingSummaryView = {
  id: string;
  status: "pending" | "submitted";
  submittedAt: string | null;
  fullName: string;
  dateOfBirth: string;
  currentAddress: string;
  emergencyContactName: string;
  emergencyContactRelation: string;
  emergencyContactPhone: string;
  hasTfn: boolean;
  tfnMasked: string;
  superFundName: string;
  superMemberNumber: string;
  bankName: string;
  bankAccountName: string;
  hasBankDetails: boolean;
  bsbMasked: string;
  bankAccountMasked: string;
  visaOrWorkRights: string;
  additionalInfo: string;
};

export type OnboardingAdminRow = OnboardingPortalView & {
  id: string;
  staffId: string;
  employmentType: string | null;
  sentAt: string | null;
  expiresAt: string;
};

export type OnboardingSensitiveAdminView = OnboardingAdminRow & {
  tfn: string;
  bsb: string;
  bankAccountNumber: string;
};

function defaultNameFromEmail(email: string): string {
  const local = email.split("@")[0]?.replace(/[._-]+/g, " ").trim();
  if (!local) return "New starter";
  return local.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Step 1 (Admin): enter a new starter's email (or pick existing staff) and email them
 * a secure link to complete their full onboarding details.
 */
export async function sendOnboardingInvite(actor: Actor, rawInput: z.input<typeof onboardingInviteInput>) {
  assert(can.writeStaff(actor));
  const data = onboardingInviteInput.parse(rawInput);

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_DAYS * 86_400_000);

  const { staffId, onboardingId, staffName } = await withTransaction(async (session) => {
    let staff = await Staff.findOne({ email: data.email }).session(session);
    if (!staff) {
      const initialName = data.name || defaultNameFromEmail(data.email);
      const [created] = await Staff.create(
        [
          {
            name: initialName,
            email: data.email,
            phone: "",
            roles: data.roles,
            access: "staff",
            employmentType: data.employmentType ?? null,
            active: true,
            placeholderContact: false,
          },
        ],
        { session },
      );
      staff = created;
      await audit(
        actor,
        {
          action: "create",
          entity: "staff",
          entityId: staff._id,
          summary: `Created staff profile for onboarding ${data.email}`,
        },
        session,
      );
    }

    const existing = await StaffOnboarding.findOne({ staffId: staff._id }).session(session);
    let savedId: Types.ObjectId;
    if (existing) {
      existing.email = data.email;
      existing.tokenHash = tokenHash;
      existing.expiresAt = expiresAt;
      existing.sentAt = now;
      // Sending/resending opens one fresh submission window while keeping non-sensitive existing answers ready.
      existing.status = "pending";
      if (!existing.fullName && data.name) existing.fullName = data.name;
      await existing.save({ session });
      savedId = existing._id;
    } else {
      const [created] = await StaffOnboarding.create(
        [
          {
            staffId: staff._id,
            email: data.email,
            tokenHash,
            expiresAt,
            status: "pending",
            sentAt: now,
            fullName: data.name || (staff.name !== defaultNameFromEmail(data.email) ? staff.name : ""),
          },
        ],
        { session },
      );
      savedId = created._id;
    }

    return { staffId: String(staff._id), onboardingId: String(savedId), staffName: staff.name };
  });

  const baseUrl = (data.baseUrl || process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const onboardingUrl = `${baseUrl}/onboarding/${rawToken}`;
  const subject = "Victoria Diagnostic Imaging – Staff Onboarding Form";

  const text = [
    `Hi ${data.name || staffName},`,
    "",
    "Welcome to Victoria Diagnostic Imaging! Please complete your staff onboarding form using the secure link below.",
    "",
    `Complete onboarding here: ${onboardingUrl}`,
    "",
    "You will be asked for:",
    "- Full Name, Date of Birth, Phone, Email, and Current Address",
    "- Emergency Contact details",
    "- Tax File Number (TFN)",
    "- Superannuation Fund Name & Member Number",
    "- Bank Account Details for Salary Deposits (Bank Name, Account Name, BSB, Account Number)",
    "- Which days & hours you are available for work",
    "- Any additional necessary details (such as visa conditions or AHPRA registration if applicable)",
    "",
    "This link stays active for 14 days.",
    "",
    "Thank you,",
    "Victoria Diagnostic Imaging",
  ].join("\n");

  const recipientName = data.name || staffName;
  const html = renderBrandedEmail({
    preheader: "Complete your secure staff onboarding form for Victoria Diagnostic Imaging.",
    category: "Staff Onboarding",
    title: "Welcome to Victoria Diagnostic Imaging",
    subtitle: "Secure employee onboarding & availability setup",
    greeting: `Hi ${recipientName},`,
    bodyHtml: `
      <p style="margin:0 0 14px 0;">Please complete your staff onboarding form using the button below so we can finish setting up your payroll and roster profile.</p>
      ${infoCalloutHtml({
        tone: "brand",
        title: "Details you will be asked to provide:",
        bodyHtml: `
          <ul style="margin:6px 0 0 18px;padding:0;line-height:1.65;">
            <li>Full Name, Date of Birth, Phone, Email &amp; Current Address</li>
            <li>Emergency Contact details &amp; optional profile photo</li>
            <li>Tax File Number (TFN) &amp; Superannuation Fund details</li>
            <li>Bank Account details for salary deposits</li>
            <li>Available working days &amp; hours (plus AHPRA / visa details if applicable)</li>
          </ul>
        `,
      })}
      ${ctaButtonHtml("Complete Onboarding Form", onboardingUrl)}
      <p style="margin:0;font-size:13px;color:#64748b;">For security, this link stays active for <strong>14 days</strong> and locks automatically after submission.</p>
    `.trim(),
    footerNote: "Sensitive tax and banking details are encrypted at rest.",
  });

  const delivery = await deliverEmail({
    intendedFor: data.email,
    intendedName: data.name || staffName,
    subject,
    text,
    html,
  });

  await withTransaction(async (session) => {
    await EmailLog.create(
      [
        {
          to: delivery.deliveredTo || "(not delivered)",
          intendedFor: data.email,
          subject,
          kind: "onboarding",
          staffId: new Types.ObjectId(staffId),
          status: delivery.status,
          error: delivery.error,
          testMode: delivery.testMode,
        },
      ],
      { session },
    );
    await audit(
      actor,
      {
        action: "onboarding-invite",
        entity: "staff",
        entityId: new Types.ObjectId(staffId),
        summary: `Sent onboarding invite to ${data.email} (${delivery.status})`,
      },
      session,
    );
  });

  return {
    onboardingId,
    staffId,
    email: data.email,
    onboardingUrl,
    mode: emailMode(),
    status: delivery.status as DeliveryStatus,
    deliveredTo: delivery.deliveredTo,
    error: delivery.error,
    testMode: delivery.testMode,
  };
}

function toPortalView(doc: Record<string, unknown>, roles: string[]): OnboardingPortalView {
  return {
    status: (doc.status as "pending" | "submitted") ?? "pending",
    email: String(doc.email ?? ""),
    roles,
    isClinical: hasClinicalRole(roles),
    fullName: String(doc.fullName ?? ""),
    dateOfBirth: doc.dateOfBirth ? formatDate(String(doc.dateOfBirth)) : "",
    phone: String(doc.phone ?? ""),
    image: String(doc.image ?? ""),
    currentAddress: String(doc.currentAddress ?? ""),
    emergencyContactName: String(doc.emergencyContactName ?? ""),
    emergencyContactRelation: String(doc.emergencyContactRelation ?? ""),
    emergencyContactPhone: String(doc.emergencyContactPhone ?? ""),
    hasTfn: Boolean(doc.tfnEncrypted),
    tfnMasked: doc.tfnLast3 ? maskTail(`******${String(doc.tfnLast3)}`, 3) : "",
    superFundName: String(doc.superFundName ?? ""),
    superMemberNumber: String(doc.superMemberNumber ?? ""),
    bankName: String(doc.bankName ?? ""),
    bankAccountName: String(doc.bankAccountName ?? ""),
    hasBankDetails: Boolean(doc.bankBsbEncrypted && doc.bankAccountEncrypted),
    bsbMasked: doc.bankBsbLast3 ? maskTail(`***${String(doc.bankBsbLast3)}`, 3) : "",
    bankAccountMasked: doc.bankAccountLast3 ? maskTail(`******${String(doc.bankAccountLast3)}`, 3) : "",
    visaOrWorkRights: String(doc.visaOrWorkRights ?? ""),
    usualDays: Array.isArray(doc.usualDays)
      ? doc.usualDays.map((u: { day: number; start: string; end: string }) => ({
          day: Number(u.day),
          start: String(u.start),
          end: String(u.end),
        }))
      : [],
    registrationNumber: String(doc.registrationNumber ?? ""),
    registrationExpiry: doc.registrationExpiry ? formatDate(String(doc.registrationExpiry)) : "",
    additionalInfo: String(doc.additionalInfo ?? ""),
    submittedAt: doc.submittedAt ? new Date(doc.submittedAt as Date).toISOString() : null,
  };
}

/** Public token-authorized read for the onboarding link. Never returns raw TFN/BSB/Account, and omits PII once submitted. */
export async function getOnboardingPortalByToken(rawToken: string): Promise<OnboardingPortalView> {
  if (!rawToken || rawToken.length < 16) throw new NotFoundError("Onboarding link");
  await connectDb();
  const doc = await StaffOnboarding.findOne({ tokenHash: sha256Hex(rawToken) }).lean();
  if (!doc) throw new NotFoundError("Onboarding link");
  if (new Date(doc.expiresAt).getTime() < Date.now()) {
    throw new UserError("This onboarding link has expired. Please ask your manager to send a fresh invite.");
  }
  const staff = await Staff.findById(doc.staffId, {
    roles: 1,
    name: 1,
    phone: 1,
    image: 1,
    usualDays: 1,
    registrationNumber: 1,
    registrationExpiry: 1,
  }).lean();
  const roles = [...((staff?.roles as string[]) ?? ["Receptionist"])];
  if (doc.status === "submitted") {
    return {
      status: "submitted",
      email: "",
      roles,
      isClinical: hasClinicalRole(roles),
      fullName: "",
      dateOfBirth: "",
      phone: "",
      image: "",
      currentAddress: "",
      emergencyContactName: "",
      emergencyContactRelation: "",
      emergencyContactPhone: "",
      hasTfn: true,
      tfnMasked: "",
      superFundName: "",
      superMemberNumber: "",
      bankName: "",
      bankAccountName: "",
      hasBankDetails: true,
      bsbMasked: "",
      bankAccountMasked: "",
      visaOrWorkRights: "",
      usualDays: [],
      registrationNumber: "",
      registrationExpiry: "",
      additionalInfo: "",
      submittedAt: doc.submittedAt ? new Date(doc.submittedAt).toISOString() : null,
    };
  }
  const merged = {
    ...doc,
    fullName: doc.fullName || staff?.name || "",
    phone: doc.phone || staff?.phone || "",
    image: doc.image || staff?.image || "",
    usualDays: doc.usualDays?.length ? doc.usualDays : (staff?.usualDays ?? []),
    registrationNumber: doc.registrationNumber || staff?.registrationNumber || "",
    registrationExpiry: doc.registrationExpiry || staff?.registrationExpiry || null,
  };
  return toPortalView(merged, roles);
}

/** Public token-authorized submission from the staff member via their emailed link (single-use until re-invited). */
export async function submitOnboardingByToken(rawToken: string, rawInput: OnboardingSubmitInput): Promise<OnboardingPortalView> {
  if (!rawToken || rawToken.length < 16) throw new NotFoundError("Onboarding link");
  const data = onboardingSubmitSchema.parse(rawInput);

  await connectDb();
  const existingDoc = await StaffOnboarding.findOne({ tokenHash: sha256Hex(rawToken) }).lean();
  if (!existingDoc) throw new NotFoundError("Onboarding link");
  if (new Date(existingDoc.expiresAt).getTime() < Date.now()) {
    throw new UserError("This onboarding link has expired. Please ask your manager to send a fresh invite.");
  }
  if (existingDoc.status === "submitted") {
    throw new UserError("This onboarding form has already been submitted. Ask your manager to send a new link if anything needs updating.");
  }

  const tfnDigits = data.tfn.replace(/\s+/g, "");
  if (tfnDigits) {
    if (!/^\d{8,9}$/.test(tfnDigits)) {
      throw new UserError("Tax File Number (TFN) must be 8 or 9 digits.");
    }
  } else if (!existingDoc.tfnEncrypted) {
    throw new UserError("Tax File Number (TFN) is required.");
  }

  const bsbDigits = data.bsb.replace(/[\s-]+/g, "");
  if (bsbDigits) {
    if (!/^\d{6}$/.test(bsbDigits)) {
      throw new UserError("BSB Number must be 6 digits (e.g. 063-000).");
    }
  } else if (!existingDoc.bankBsbEncrypted) {
    throw new UserError("BSB Number is required.");
  }

  const accountDigits = data.bankAccountNumber.replace(/[\s-]+/g, "");
  if (accountDigits) {
    if (!/^\d{6,10}$/.test(accountDigits)) {
      throw new UserError("Account Number must be 6 to 10 digits.");
    }
  } else if (!existingDoc.bankAccountEncrypted) {
    throw new UserError("Bank Account Number is required.");
  }

  const bsbFormatted = bsbDigits ? `${bsbDigits.slice(0, 3)}-${bsbDigits.slice(3)}` : "";

  const updated = await withTransaction(async (session) => {
    const doc = await StaffOnboarding.findById(existingDoc._id).session(session);
    if (!doc) throw new NotFoundError("Onboarding link");
    if (doc.status === "submitted") {
      throw new UserError("This onboarding form has already been submitted. Ask your manager to send a new link if anything needs updating.");
    }

    const staff = await Staff.findById(doc.staffId).session(session);
    if (!staff) throw new NotFoundError("Staff member");

    // Login email is locked to the invited address; only admins can change staff.email.
    doc.email = staff.email;

    doc.fullName = data.fullName;
    doc.dateOfBirth = data.dateOfBirth;
    doc.phone = data.phone;
    if (data.image) doc.image = data.image;
    doc.currentAddress = data.currentAddress;
    doc.emergencyContactName = data.emergencyContactName;
    doc.emergencyContactRelation = data.emergencyContactRelation;
    doc.emergencyContactPhone = data.emergencyContactPhone;
    if (tfnDigits) {
      doc.tfnEncrypted = encryptSecret(tfnDigits);
      doc.tfnLast3 = tfnDigits.slice(-3);
    }
    doc.superFundName = data.superFundName;
    doc.superMemberNumber = data.superMemberNumber;
    doc.bankName = data.bankName;
    doc.bankAccountName = data.bankAccountName;
    if (bsbFormatted) {
      doc.bankBsbEncrypted = encryptSecret(bsbFormatted);
      doc.bankBsbLast3 = bsbDigits.slice(-3);
    }
    if (accountDigits) {
      doc.bankAccountEncrypted = encryptSecret(accountDigits);
      doc.bankAccountLast3 = accountDigits.slice(-3);
    }
    doc.visaOrWorkRights = data.visaOrWorkRights;
    doc.set("usualDays", data.usualDays);
    doc.registrationNumber = data.registrationNumber;
    doc.registrationExpiry = data.registrationExpiry || null;
    doc.additionalInfo = data.additionalInfo;
    doc.status = "submitted";
    doc.submittedAt = new Date();
    await doc.save({ session });

    staff.name = data.fullName;
    staff.phone = data.phone;
    if (data.image) staff.image = data.image;
    staff.placeholderContact = false;
    if (data.usualDays.length > 0) staff.set("usualDays", data.usualDays);
    if (data.registrationNumber) staff.registrationNumber = data.registrationNumber;
    if (data.registrationExpiry) staff.registrationExpiry = data.registrationExpiry;
    await staff.save({ session });

    await audit(
      SYSTEM_ACTOR,
      {
        action: "onboarding-submit",
        entity: "staff",
        entityId: staff._id,
        summary: `${data.fullName} (${doc.email}) completed staff onboarding`,
      },
      session,
    );

    return { doc: doc.toObject(), roles: [...(staff.roles as string[])] };
  });

  // Notify admin (never including sensitive TFN/bank values in email).
  const adminEmail = process.env.ADMIN_EMAIL?.trim();
  if (adminEmail) {
    const subject = `Onboarding completed: ${data.fullName}`;
    const text = `${data.fullName} (${data.email}) submitted their onboarding details. Open the Staff -> Onboard staff page to review.`;
    const html = renderBrandedEmail({
      preheader: `${data.fullName} completed their staff onboarding form.`,
      category: "Admin Notification",
      title: `Onboarding completed: ${data.fullName}`,
      subtitle: "Ready for manager review",
      bodyHtml: `
        <p style="margin:0 0 14px 0;"><strong>${escapeHtml(data.fullName)}</strong> (${escapeHtml(data.email)}) has submitted their staff onboarding form.</p>
        ${infoCalloutHtml({
          tone: "ok",
          title: "Next step",
          bodyHtml: "Sign in to <strong>VDI Roster</strong> and open <strong>Staff &rarr; Onboard new staff</strong> to review their profile, availability, and encrypted payroll details.",
        })}
      `.trim(),
      footerNote: "Sensitive payroll fields are never sent by email and remain encrypted in the portal.",
    });
    const delivery = await deliverEmail({ intendedFor: adminEmail, intendedName: "Admin", subject, text, html });
    await EmailLog.create({
      to: delivery.deliveredTo || "(not delivered)",
      intendedFor: adminEmail,
      subject,
      kind: "onboarding",
      staffId: existingDoc.staffId,
      status: delivery.status,
      error: delivery.error,
      testMode: delivery.testMode,
    }).catch(() => undefined);
  }

  return toPortalView(updated.doc, updated.roles);
}

/** Build a safe, masked onboarding summary for profile pages (never includes raw TFN/BSB/Account or ciphertext). */
export function toOnboardingSummary(doc: Record<string, unknown>): OnboardingSummaryView {
  return {
    id: String(doc._id ?? ""),
    status: (doc.status as "pending" | "submitted") ?? "pending",
    submittedAt: doc.submittedAt ? new Date(doc.submittedAt as Date).toISOString() : null,
    fullName: String(doc.fullName ?? ""),
    dateOfBirth: doc.dateOfBirth ? formatDate(String(doc.dateOfBirth)) : "",
    currentAddress: String(doc.currentAddress ?? ""),
    emergencyContactName: String(doc.emergencyContactName ?? ""),
    emergencyContactRelation: String(doc.emergencyContactRelation ?? ""),
    emergencyContactPhone: String(doc.emergencyContactPhone ?? ""),
    hasTfn: Boolean(doc.tfnEncrypted),
    tfnMasked: doc.tfnLast3 ? maskTail(`******${String(doc.tfnLast3)}`, 3) : "",
    superFundName: String(doc.superFundName ?? ""),
    superMemberNumber: String(doc.superMemberNumber ?? ""),
    bankName: String(doc.bankName ?? ""),
    bankAccountName: String(doc.bankAccountName ?? ""),
    hasBankDetails: Boolean(doc.bankBsbEncrypted && doc.bankAccountEncrypted),
    bsbMasked: doc.bankBsbLast3 ? maskTail(`***${String(doc.bankBsbLast3)}`, 3) : "",
    bankAccountMasked: doc.bankAccountLast3 ? maskTail(`******${String(doc.bankAccountLast3)}`, 3) : "",
    visaOrWorkRights: String(doc.visaOrWorkRights ?? ""),
    additionalInfo: String(doc.additionalInfo ?? ""),
  };
}

/** Admin only: fetch the masked onboarding summary for one staff member's profile page. */
export async function getOnboardingSummaryForAdmin(actor: Actor, staffId: string): Promise<OnboardingSummaryView | null> {
  assert(can.readFullStaffRecord(actor));
  if (!Types.ObjectId.isValid(staffId)) return null;
  await connectDb();
  const doc = await StaffOnboarding.findOne({ staffId: new Types.ObjectId(staffId) }).sort({ createdAt: -1 }).lean();
  if (!doc) return null;
  return toOnboardingSummary(doc as unknown as Record<string, unknown>);
}

/** Admin only: list all staff onboarding invites and submitted profiles (sensitive values masked). */
export async function listOnboardingsForAdmin(actor: Actor): Promise<OnboardingAdminRow[]> {
  assert(can.readFullStaffRecord(actor));
  await connectDb();
  const docs = await StaffOnboarding.find({}).sort({ createdAt: -1 }).lean();
  const staffIds = [...new Set(docs.map((d) => d.staffId))];
  const staffDocs = await Staff.find({ _id: { $in: staffIds } }, { roles: 1, employmentType: 1 }).lean();
  const staffById = new Map(staffDocs.map((s) => [String(s._id), s]));

  return docs.map((d) => {
    const st = staffById.get(String(d.staffId));
    const base = toPortalView(d, [...((st?.roles as string[]) ?? ["Receptionist"])]);
    return {
      ...base,
      id: String(d._id),
      staffId: String(d.staffId),
      employmentType: st?.employmentType ?? null,
      sentAt: d.sentAt ? new Date(d.sentAt).toISOString() : null,
      expiresAt: new Date(d.expiresAt).toISOString(),
    };
  });
}

/** Admin only: decrypt TFN, BSB, and bank account number for one onboarding record and record audit access. */
export async function getOnboardingDetailForAdmin(actor: Actor, onboardingId: string): Promise<OnboardingSensitiveAdminView> {
  assert(can.readFullStaffRecord(actor));
  if (!Types.ObjectId.isValid(onboardingId)) throw new NotFoundError("Onboarding record");
  await connectDb();
  const doc = await StaffOnboarding.findById(onboardingId).lean();
  if (!doc) throw new NotFoundError("Onboarding record");
  const st = await Staff.findById(doc.staffId, { roles: 1, employmentType: 1 }).lean();
  const base = toPortalView(doc, [...((st?.roles as string[]) ?? ["Receptionist"])]);

  await audit(actor, {
    action: "onboarding-view-sensitive",
    entity: "staff",
    entityId: doc.staffId,
    summary: `Viewed sensitive onboarding details for ${base.fullName || base.email}`,
  });

  return {
    ...base,
    id: String(doc._id),
    staffId: String(doc.staffId),
    employmentType: st?.employmentType ?? null,
    sentAt: doc.sentAt ? new Date(doc.sentAt).toISOString() : null,
    expiresAt: new Date(doc.expiresAt).toISOString(),
    tfn: decryptSecret(doc.tfnEncrypted ?? ""),
    bsb: decryptSecret(doc.bankBsbEncrypted ?? ""),
    bankAccountNumber: decryptSecret(doc.bankAccountEncrypted ?? ""),
  };
}

/**
 * Admin only: update (or create) onboarding details for any staff member.
 * Blank TFN / BSB / Account inputs keep the existing encrypted values intact.
 * Syncs profile fields back to the Staff record and records only changed field names in the audit log.
 */
export async function updateOnboardingForAdmin(
  actor: Actor,
  staffId: string,
  rawInput: AdminOnboardingUpdateInput,
): Promise<OnboardingSummaryView> {
  assert(can.writeStaff(actor));
  if (!Types.ObjectId.isValid(staffId)) throw new NotFoundError("Staff member");
  const data = adminOnboardingUpdateSchema.parse(rawInput);

  if (data.dateOfBirth && data.dateOfBirth >= todayInMelbourne()) {
    throw new UserError("Date of birth must be in the past.");
  }

  const tfnDigits = (data.tfn ?? "").replace(/\s+/g, "");
  if (tfnDigits && !/^\d{8,9}$/.test(tfnDigits)) {
    throw new UserError("Tax File Number (TFN) must be 8 or 9 digits.");
  }
  const bsbDigits = (data.bsb ?? "").replace(/[\s-]+/g, "");
  if (bsbDigits && !/^\d{6}$/.test(bsbDigits)) {
    throw new UserError("BSB Number must be 6 digits (e.g. 063-000).");
  }
  const accountDigits = (data.bankAccountNumber ?? "").replace(/[\s-]+/g, "");
  if (accountDigits && !/^\d{6,10}$/.test(accountDigits)) {
    throw new UserError("Account Number must be 6 to 10 digits.");
  }
  const bsbFormatted = bsbDigits ? `${bsbDigits.slice(0, 3)}-${bsbDigits.slice(3)}` : "";

  await connectDb();
  return withTransaction(async (session) => {
    const staff = await Staff.findById(staffId).session(session);
    if (!staff) throw new NotFoundError("Staff member");

    let doc = await StaffOnboarding.findOne({ staffId: staff._id }).sort({ createdAt: -1 }).session(session);
    const isNew = !doc;
    if (!doc) {
      const [created] = await StaffOnboarding.create(
        [
          {
            staffId: staff._id,
            email: staff.email,
            tokenHash: sha256Hex(randomBytes(32).toString("base64url")),
            expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
            status: data.status ?? "submitted",
            submittedAt: (data.status ?? "submitted") === "submitted" ? new Date() : null,
            fullName: staff.name,
            phone: staff.phone ?? "",
            registrationNumber: staff.registrationNumber ?? "",
            registrationExpiry: staff.registrationExpiry ?? null,
          },
        ],
        { session },
      );
      doc = created;
    }

    const changed: string[] = [];
    const setStr = (field: "fullName" | "phone" | "currentAddress" | "emergencyContactName" | "emergencyContactRelation" | "emergencyContactPhone" | "superFundName" | "superMemberNumber" | "bankName" | "bankAccountName" | "visaOrWorkRights" | "registrationNumber" | "additionalInfo", val: string | undefined) => {
      if (val === undefined) return;
      if (doc[field] !== val) {
        doc[field] = val;
        changed.push(field);
      }
    };

    if (data.email !== undefined && data.email !== "" && data.email !== staff.email) {
      const collision = await Staff.findOne({ email: data.email, _id: { $ne: staff._id } }).session(session).lean();
      if (collision) throw new UserError(`Another staff member already uses ${data.email}.`);
      staff.email = data.email;
      doc.email = data.email;
      changed.push("email");
    } else if (doc.email !== staff.email) {
      doc.email = staff.email;
    }

    setStr("fullName", data.fullName);
    setStr("phone", data.phone);
    setStr("currentAddress", data.currentAddress);
    setStr("emergencyContactName", data.emergencyContactName);
    setStr("emergencyContactRelation", data.emergencyContactRelation);
    setStr("emergencyContactPhone", data.emergencyContactPhone);
    setStr("superFundName", data.superFundName);
    setStr("superMemberNumber", data.superMemberNumber);
    setStr("bankName", data.bankName);
    setStr("bankAccountName", data.bankAccountName);
    setStr("visaOrWorkRights", data.visaOrWorkRights);
    setStr("registrationNumber", data.registrationNumber);
    setStr("additionalInfo", data.additionalInfo);

    if (data.dateOfBirth !== undefined && doc.dateOfBirth !== (data.dateOfBirth || null)) {
      doc.dateOfBirth = data.dateOfBirth || null;
      changed.push("dateOfBirth");
    }
    if (data.registrationExpiry !== undefined && doc.registrationExpiry !== (data.registrationExpiry || null)) {
      doc.registrationExpiry = data.registrationExpiry || null;
      changed.push("registrationExpiry");
    }
    if (data.usualDays !== undefined) {
      doc.set("usualDays", data.usualDays);
      staff.set("usualDays", data.usualDays);
      changed.push("usualDays");
    }

    if (tfnDigits) {
      doc.tfnEncrypted = encryptSecret(tfnDigits);
      doc.tfnLast3 = tfnDigits.slice(-3);
      changed.push("tfn");
    }
    if (bsbFormatted) {
      doc.bankBsbEncrypted = encryptSecret(bsbFormatted);
      doc.bankBsbLast3 = bsbDigits.slice(-3);
      changed.push("bsb");
    }
    if (accountDigits) {
      doc.bankAccountEncrypted = encryptSecret(accountDigits);
      doc.bankAccountLast3 = accountDigits.slice(-3);
      changed.push("bankAccountNumber");
    }

    if (data.status && data.status !== doc.status) {
      doc.status = data.status;
      if (data.status === "submitted" && !doc.submittedAt) {
        doc.submittedAt = new Date();
      }
      changed.push("status");
    }

    await doc.save({ session });

    // Keep linked Staff record aligned with core identity/contact fields.
    if (data.fullName !== undefined && data.fullName.length > 0) staff.name = data.fullName;
    if (data.phone !== undefined) staff.phone = data.phone;
    if (data.registrationNumber !== undefined) staff.registrationNumber = data.registrationNumber;
    if (data.registrationExpiry !== undefined) staff.registrationExpiry = data.registrationExpiry || null;
    if ((data.phone && data.phone.length > 0) || (data.email && data.email.length > 0)) {
      staff.placeholderContact = false;
    }
    await staff.save({ session });

    await audit(
      actor,
      {
        action: "onboarding-update-by-admin",
        entity: "staff",
        entityId: staff._id,
        summary: `${isNew ? "Created" : "Updated"} onboarding details for ${staff.name}${changed.length ? ` (${changed.join(", ")})` : ""}`,
      },
      session,
    );

    return toOnboardingSummary(doc.toObject() as unknown as Record<string, unknown>);
  });
}
