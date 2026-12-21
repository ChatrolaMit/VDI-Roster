import type { SiteView } from "@/lib/services/sites";

export type SiteFormValues = {
  name: string;
  address: string;
  kind: string;
  active: boolean;
  hours: { day: number; open: boolean; from: string; to: string }[];
  /** key "Role_day" -> count as typed */
  requirements: Record<string, string>;
};

export function emptySiteValues(): SiteFormValues {
  return {
    name: "",
    address: "",
    kind: "clinic",
    active: true,
    hours: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, open: day <= 5, from: "08:30", to: "17:30" })),
    requirements: {},
  };
}

export function siteValues(s: SiteView): SiteFormValues {
  return {
    name: s.name,
    address: s.address,
    kind: s.kind,
    active: s.active,
    hours: [1, 2, 3, 4, 5, 6, 7].map((day) => {
      const h = s.hours.find((x) => x.day === day);
      return h ? { day, open: true, from: h.open, to: h.close } : { day, open: false, from: "08:30", to: "17:30" };
    }),
    requirements: Object.fromEntries(s.requirements.map((r) => [`${r.role}_${r.day}`, String(r.count)])),
  };
}
