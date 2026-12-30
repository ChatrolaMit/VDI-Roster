import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { DAY_SHORT, dayOfWeek, formatDate } from "../time";
import type { VersionDetail } from "./history";

/**
 * Exports of a published roster version. No phone numbers, emails or leave
 * details are included: only who works where and when.
 */

const STATUS_LABEL: Record<string, string> = { filled: "Filled", unfilled: "Unfilled", unconfirmed: "Unconfirmed", closed: "Closed" };

const safeCell = (val: string) => (/^[=+\-@\t\r]/.test(val) ? `'${val}` : val);

const rows = (v: VersionDetail) =>
  v.shifts.map((s) => ({
    date: formatDate(s.localDate),
    day: DAY_SHORT[dayOfWeek(s.localDate)],
    site: safeCell(s.siteName),
    role: s.role,
    person: s.status === "filled" ? safeCell(s.staffName) : "",
    start: s.startLocal,
    end: s.endLocal,
    status: STATUS_LABEL[s.status] ?? s.status,
    note: safeCell(s.note),
  }));

export function exportFileName(v: VersionDetail, ext: "xlsx" | "pdf") {
  const safeStart = v.startDate.replace(/[^0-9-]/g, "");
  return `VDI roster ${safeStart} v${v.version}.${ext}`;
}

export async function versionToXlsx(v: VersionDetail): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "VDI Roster";
  wb.created = new Date(v.publishedAt);
  const ws = wb.addWorksheet("Roster", { views: [{ state: "frozen", ySplit: 3 }] });
  ws.addRow([safeCell(`${v.name} – version ${v.version}`)]).font = { bold: true, size: 14 };
  ws.addRow([safeCell(`${formatDate(v.startDate)} to ${formatDate(v.endDate)} · published ${formatDate(v.publishedAt.slice(0, 10))} by ${v.publishedByName}`)]);
  ws.columns = [
    { key: "date", width: 12 },
    { key: "day", width: 6 },
    { key: "site", width: 28 },
    { key: "role", width: 14 },
    { key: "person", width: 24 },
    { key: "start", width: 8 },
    { key: "end", width: 8 },
    { key: "status", width: 12 },
    { key: "note", width: 40 },
  ];
  const header = ws.addRow(["Date", "Day", "Site", "Role", "Person", "Start", "End", "Status", "Note"]);
  header.font = { bold: true };
  header.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD5E9F5" } };
    c.border = { bottom: { style: "thin" } };
  });
  for (const r of rows(v)) ws.addRow(r);
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: 9 } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function versionToPdf(v: VersionDetail): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, info: { Title: `${v.name} v${v.version}` } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  doc.font("Helvetica-Bold").fontSize(16).text(`${v.name} – version ${v.version}`);
  doc
    .font("Helvetica")
    .fontSize(9)
    .fillColor("#444")
    .text(`${formatDate(v.startDate)} to ${formatDate(v.endDate)} · published ${formatDate(v.publishedAt.slice(0, 10))} by ${v.publishedByName}`)
    .fillColor("black")
    .moveDown(0.6);

  const cols = [
    { k: "date", t: "Date", w: 62 },
    { k: "day", t: "Day", w: 30 },
    { k: "site", t: "Site", w: 150 },
    { k: "role", t: "Role", w: 78 },
    { k: "person", t: "Person", w: 120 },
    { k: "start", t: "Start", w: 38 },
    { k: "end", t: "End", w: 38 },
    { k: "status", t: "Status", w: 64 },
    { k: "note", t: "Note", w: 190 },
  ] as const;
  const left = doc.page.margins.left;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const line = (vals: Record<string, string>, bold = false) => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8.5);
    const h = Math.max(...cols.map((c) => doc.heightOfString(vals[c.k] || " ", { width: c.w - 4 }))) + 4;
    if (doc.y + h > bottom()) {
      doc.addPage();
      if (!bold) line(Object.fromEntries(cols.map((c) => [c.k, c.t])), true);
    }
    const y = doc.y;
    let x = left;
    for (const c of cols) {
      doc.text(vals[c.k] || "", x + 2, y + 2, { width: c.w - 4 });
      x += c.w;
    }
    doc.moveTo(left, y + h).lineTo(x, y + h).lineWidth(0.3).strokeColor("#bbb").stroke();
    doc.x = left;
    doc.y = y + h;
  };
  line(Object.fromEntries(cols.map((c) => [c.k, c.t])), true);
  let lastDate = "";
  for (const r of rows(v)) {
    if (lastDate && r.date !== lastDate) doc.y += 3;
    lastDate = r.date;
    line(r);
  }
  doc.end();
  return done;
}
