import { GoogleApiError, type CalendarApi, type GEvent } from "@/lib/google";

/**
 * In-memory Google Calendar that behaves like the real API where it matters:
 * - inserting an id that exists (even cancelled) → 409
 * - update with a stale If-Match etag → 412
 * - delete marks the event "cancelled" and changes its etag
 */
export class FakeCalendar implements CalendarApi {
  calendars = new Map<string, Map<string, GEvent>>();
  calls: { op: string; calendarId: string; eventId?: string; ifMatch?: string | null }[] = [];
  private n = 0;
  private failures: { op?: string; status: number; afterApply?: boolean }[] = [];

  private cal(id: string) {
    if (!this.calendars.has(id)) this.calendars.set(id, new Map());
    return this.calendars.get(id)!;
  }
  private etag() {
    return `"e${++this.n}"`;
  }
  /** Make the next matching call fail. afterApply: Google did it, but the reply was lost. */
  failNext(f: { op?: string; status?: number; afterApply?: boolean }) {
    this.failures.push({ status: 503, ...f });
  }
  private maybeFail(op: string, phase: "before" | "after") {
    const i = this.failures.findIndex((f) => (!f.op || f.op === op) && Boolean(f.afterApply) === (phase === "after"));
    if (i === -1) return;
    const [f] = this.failures.splice(i, 1);
    throw new GoogleApiError(f.status, `Simulated ${f.status} on ${op}`);
  }

  async insertEvent(calendarId: string, event: GEvent) {
    this.calls.push({ op: "insert", calendarId, eventId: event.id });
    this.maybeFail("insert", "before");
    const c = this.cal(calendarId);
    if (c.has(event.id)) throw new GoogleApiError(409, "The requested identifier already exists.");
    const e = { ...structuredClone(event), etag: this.etag(), status: event.status ?? "confirmed" };
    c.set(event.id, e);
    this.maybeFail("insert", "after");
    return structuredClone(e);
  }
  async updateEvent(calendarId: string, eventId: string, event: GEvent, ifMatch?: string | null) {
    this.calls.push({ op: "update", calendarId, eventId, ifMatch: ifMatch ?? null });
    this.maybeFail("update", "before");
    const c = this.cal(calendarId);
    const cur = c.get(eventId);
    if (!cur) throw new GoogleApiError(404, "Not Found");
    if (ifMatch && ifMatch !== cur.etag) throw new GoogleApiError(412, "Precondition Failed");
    const e = { ...structuredClone(event), id: eventId, etag: this.etag(), status: event.status ?? "confirmed" };
    c.set(eventId, e);
    this.maybeFail("update", "after");
    return structuredClone(e);
  }
  async getEvent(calendarId: string, eventId: string) {
    this.calls.push({ op: "get", calendarId, eventId });
    const e = this.cal(calendarId).get(eventId);
    if (!e) throw new GoogleApiError(404, "Not Found");
    return structuredClone(e);
  }
  async deleteEvent(calendarId: string, eventId: string) {
    this.calls.push({ op: "delete", calendarId, eventId });
    this.maybeFail("delete", "before");
    const e = this.cal(calendarId).get(eventId);
    if (!e || e.status === "cancelled") return;
    e.status = "cancelled";
    e.etag = this.etag();
  }
  async createCalendar(summary: string) {
    this.calls.push({ op: "createCalendar", calendarId: summary });
    const id = `cal-${summary}`;
    this.cal(id);
    return id;
  }

  // ---- helpers for tests
  /** Someone edits the event directly in Google Calendar. */
  editInGoogle(calendarId: string, eventId: string, patch: Partial<GEvent>) {
    const e = this.cal(calendarId).get(eventId)!;
    Object.assign(e, patch, { etag: this.etag() });
  }
  /** A guest accepts the invitation (changes etag, not our fields). */
  guestReplies(calendarId: string, eventId: string) {
    const e = this.cal(calendarId).get(eventId)!;
    e.attendees = (e.attendees ?? []).map((a) => ({ ...a, responseStatus: "accepted" }));
    e.etag = this.etag();
  }
  live(calendarId?: string) {
    const all = calendarId ? [this.cal(calendarId)] : [...this.calendars.values()];
    return all.flatMap((c) => [...c.values()]).filter((e) => e.status !== "cancelled");
  }
  count(op: string) {
    return this.calls.filter((c) => c.op === op).length;
  }
}
