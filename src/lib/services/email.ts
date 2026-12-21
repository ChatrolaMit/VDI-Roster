import { connectDb, withTransaction } from "../db";
import { Availability, EmailLog, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { addDays, formatDate, melbourneToUtc, mondayOf, parseAnyDate } from "../time";
import { audit } from "./audit";
import { deliverEmail, emailMode, escapeHtml } from "../mail";

export type AvailabilityDeadline = {
  weekStart: string;
  deadlineDate: string;
  label: string;
  passed: boolean;
};

export function getAvailabilityDeadline(weekInput: string, now: Date = new Date()): AvailabilityDeadline {
  const weekStart = mondayOf(parseAnyDate(weekInput));
  const deadlineDate = addDays(weekStart, -2); // Saturday before the week starts
  const cutoffMs = melbourneToUtc(deadlineDate, "23:59").getTime() + 59_999;
  return {
    weekStart,
    deadlineDate,
    label: `Saturday ${formatDate(deadlineDate)}, 11:59 pm`,
    passed: now.getTime() > cutoffMs,
  };
}

export type ReceptionEmailSummary = {
  weekStart: string;
  deadlineLabel: string;
  availabilityUrl: string;
  mode: "live" | "test_delivery" | "test_log" | "unconfigured";
  totalMatched: number;
  sentCount: number;
  failedCount: number;
  /** Recorded in the email log but deliberately not delivered (test mode). */
  notSentCount: number;
  skippedPlaceholder: number;
  recipients: { name: string; intendedFor: string; deliveredTo: string; status: "sent" | "failed" | "not_sent"; error: string }[];
};

/**
 * One-click action for admins: email all active receptionists asking them to submit
 * their availability for `weekInput` before Saturday 11:59 PM Melbourne time.
 */
export async function sendReceptionAvailabilityEmails(
  actor: Actor,
  weekInput: string,
  opts: { baseUrl?: string; onlyPending?: boolean; now?: Date } = {},
): Promise<ReceptionEmailSummary> {
  assert(can.writeStaff(actor));
  const deadline = getAvailabilityDeadline(weekInput, opts.now);
  const weekStart = deadline.weekStart;
  await connectDb();

  const receptionists = await Staff.find(
    { active: true, roles: "Receptionist", access: { $ne: "admin" } },
    { name: 1, email: 1, placeholderContact: 1 },
  )
    .sort({ name: 1 })
    .lean();

  let targets = receptionists;
  if (opts.onlyPending && targets.length > 0) {
    const submitted = await Availability.find(
      { weekStart, staffId: { $in: targets.map((t) => t._id) } },
      { staffId: 1 },
    ).lean();
    const submittedIds = new Set(submitted.map((s) => String(s.staffId)));
    targets = targets.filter((t) => !submittedIds.has(String(t._id)));
  }

  const { testMode, provider } = emailMode();
  const hasProvider = provider !== null;
  const baseUrl = (opts.baseUrl || process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const availabilityUrl = `${baseUrl}/availability?week=${weekStart}`;

  const mode: ReceptionEmailSummary["mode"] = hasProvider
    ? testMode
      ? "test_delivery"
      : "live"
    : testMode
      ? "test_log"
      : "unconfigured";

  const subject = `Reception availability needed for week of ${formatDate(weekStart)} (due ${deadline.label})`;
  let skippedPlaceholder = 0;
  const logRows: {
    to: string;
    intendedFor: string;
    subject: string;
    kind: "availability";
    staffId: unknown;
    weekStart: string;
    status: "sent" | "failed" | "not_sent";
    error: string;
    testMode: boolean;
  }[] = [];
  const recipients: ReceptionEmailSummary["recipients"] = [];

  for (const person of targets) {
    if (!testMode && person.placeholderContact) {
      skippedPlaceholder++;
      continue;
    }

    const text = [
      `Hi ${person.name},`,
      "",
      `Please submit how many days you are available and which days you can work for the week of ${formatDate(weekStart)} before ${deadline.label}.`,
      "",
      `Submit your availability here: ${availabilityUrl}`,
      "",
      "Thank you,",
      "Victoria Diagnostic Imaging Roster",
    ].join("\n");

    const html = `
      <p>Hi ${escapeHtml(person.name)},</p>
      <p>Please submit <strong>how many days you are available</strong> and <strong>which days you can work</strong> for the week of <strong>${escapeHtml(formatDate(weekStart))}</strong> before <strong>${escapeHtml(deadline.label)}</strong>.</p>
      <p><a href="${escapeHtml(availabilityUrl)}">Open Weekly Availability</a></p>
      <p>Thank you,<br/>Victoria Diagnostic Imaging Roster</p>
    `.trim();

    const delivery = await deliverEmail({ intendedFor: person.email, intendedName: person.name, subject, text, html });
    const { status, error, deliveredTo } = delivery;
    logRows.push({
      to: deliveredTo || "(not delivered)",
      intendedFor: person.email,
      subject,
      kind: "availability",
      staffId: person._id,
      weekStart,
      status,
      error,
      testMode,
    });
    recipients.push({ name: person.name, intendedFor: person.email, deliveredTo: deliveredTo || "(not delivered)", status, error });
  }

  const sentCount = recipients.filter((r) => r.status === "sent").length;
  const failedCount = recipients.filter((r) => r.status === "failed").length;
  const notSentCount = recipients.filter((r) => r.status === "not_sent").length;

  await withTransaction(async (session) => {
    if (logRows.length > 0) {
      await EmailLog.insertMany(logRows, { session });
    }
    await audit(
      actor,
      {
        action: "email-availability",
        entity: "staff",
        summary: `Sent reception availability request for week of ${formatDate(weekStart)} (${sentCount} sent, ${failedCount} failed, ${notSentCount} logged only, ${skippedPlaceholder} skipped, mode: ${mode})`,
      },
      session,
    );
  });

  return {
    weekStart,
    deadlineLabel: deadline.label,
    availabilityUrl,
    mode,
    totalMatched: targets.length,
    sentCount,
    failedCount,
    notSentCount,
    skippedPlaceholder,
    recipients,
  };
}

export async function listRecentAvailabilityEmails(actor: Actor, limit = 15) {
  assert(can.readEmailLog(actor));
  await connectDb();
  const docs = await EmailLog.find({ kind: "availability" }).sort({ createdAt: -1 }).limit(limit).lean();
  return docs.map((d) => {
    const createdAt = "createdAt" in d && d.createdAt ? new Date(d.createdAt as Date).toISOString() : "";
    return {
      id: String(d._id),
      to: d.to,
      intendedFor: d.intendedFor ?? "",
      subject: d.subject,
      status: d.status as "sent" | "failed" | "not_sent",
      error: d.error ?? "",
      testMode: Boolean(d.testMode),
      createdAt,
    };
  });
}
