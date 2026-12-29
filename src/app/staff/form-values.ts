import type { StaffFullView } from "@/lib/permissions";
import { formatDate } from "@/lib/time";

export type StaffFormValues = {
  name: string;
  email: string;
  phone: string;
  image: string;
  roles: string[];
  access: string;
  siteIds: string[];
  managedSiteIds: string[];
  usualDays: { day: number; on: boolean; start: string; end: string }[];
  employmentType: string;
  registrationNumber: string;
  /** DD/MM/YYYY as typed */
  registrationExpiry: string;
  active: boolean;
  placeholderContact: boolean;
};

export function emptyStaffValues(): StaffFormValues {
  return {
    name: "",
    email: "",
    phone: "",
    image: "",
    roles: [],
    access: "staff",
    siteIds: [],
    managedSiteIds: [],
    usualDays: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, on: false, start: "08:30", end: "17:30" })),
    employmentType: "",
    registrationNumber: "",
    registrationExpiry: "",
    active: true,
    placeholderContact: false,
  };
}

export function staffValues(s: StaffFullView): StaffFormValues {
  const empty = emptyStaffValues();
  return {
    name: s.name,
    email: s.email,
    phone: s.phone,
    image: s.image,
    roles: s.roles,
    access: s.access,
    siteIds: s.siteIds,
    managedSiteIds: s.managedSiteIds,
    usualDays: empty.usualDays.map((d) => {
      const u = s.usualDays.find((x) => x.day === d.day);
      return u ? { day: d.day, on: true, start: u.start, end: u.end } : d;
    }),
    employmentType: s.employmentType ?? "",
    registrationNumber: s.registrationNumber,
    registrationExpiry: s.registrationExpiry ? formatDate(s.registrationExpiry) : "",
    active: s.active,
    placeholderContact: s.placeholderContact,
  };
}
