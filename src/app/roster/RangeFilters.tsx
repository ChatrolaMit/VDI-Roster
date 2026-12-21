import { Button, inputCls } from "@/components/ui";

/** Plain GET form: works without JavaScript. */
export function RangeFilters({
  children,
  people,
  sites,
  staffId,
  siteId,
  showPerson,
}: {
  children?: React.ReactNode;
  people: { id: string; name: string }[];
  sites: { id: string; name: string }[];
  staffId: string;
  siteId?: string;
  showPerson: boolean;
}) {
  return (
    <form className="mb-4 flex flex-wrap items-end gap-3">
      {children}
      {showPerson && (
        <label className="min-w-52">
          <span className="text-sm font-medium">Person</span>
          <select name="staffId" defaultValue={staffId} className={inputCls}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {siteId !== undefined && (
        <label className="min-w-52">
          <span className="text-sm font-medium">Site</span>
          <select name="siteId" defaultValue={siteId} className={inputCls}>
            <option value="">All sites</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button kind="secondary">Show</Button>
    </form>
  );
}
