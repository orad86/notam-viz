import type { PeakDay } from '@/lib/analytics/aggregate';

const dayFmt = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const pad = (h: number) => String(h).padStart(2, '0');

// The busiest days, with the hour and the city that made them so. One hour or
// one city holding most of a day points at a single caller, not new users.
export default function PeakTable({ peaks }: { peaks: PeakDay[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-ink-3">
          <tr className="border-b border-rule">
            <th className="py-1.5 pe-3 text-start font-normal">Day</th>
            <th className="py-1.5 pe-3 text-end font-normal">Launches</th>
            <th className="py-1.5 pe-3 text-start font-normal">Busiest hour</th>
            <th className="py-1.5 text-start font-normal">Top city</th>
          </tr>
        </thead>
        <tbody>
          {peaks.map((p) => (
            <tr key={p.date} className="border-b border-rule/60 last:border-0">
              <td className="whitespace-nowrap py-1.5 pe-3">
                {dayFmt.format(new Date(`${p.date}T00:00:00Z`))}
              </td>
              <td className="py-1.5 pe-3 text-end font-mono tabular-nums">{p.total}</td>
              <td className="whitespace-nowrap py-1.5 pe-3">
                {pad(p.hour)}:00 <span className="text-ink-3">· {p.hourCount}</span>
              </td>
              <td className="py-1.5">
                {p.city ? (
                  <>
                    {p.city.name} <span className="text-ink-3">· {p.city.count}</span>
                  </>
                ) : (
                  '–'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
