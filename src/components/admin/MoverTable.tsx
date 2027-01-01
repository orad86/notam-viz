import type { Mover } from '@/lib/analytics/aggregate';
import { isPlatform, PLATFORM_LABELS } from '@/lib/analytics/classify';

function nameOf(m: Mover): string {
  return m.kind === 'platform' && isPlatform(m.name) ? PLATFORM_LABELS[m.name] : m.name;
}

// Platforms and cities ranked by how much they moved. Platform and city are
// two views of the same launches, so the rows do not add up to the total.
export default function MoverTable({ movers }: { movers: Mover[] }) {
  if (movers.length === 0) {
    return <p className="text-sm text-ink-3">Nothing changed against the previous period.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-ink-3">
          <tr className="border-b border-rule">
            <th className="py-1.5 pe-3 text-start font-normal">Platform or city</th>
            <th className="py-1.5 pe-3 text-end font-normal">Before</th>
            <th className="py-1.5 pe-3 text-end font-normal">Now</th>
            <th className="py-1.5 text-end font-normal">Change</th>
          </tr>
        </thead>
        <tbody>
          {movers.map((m) => (
            <tr key={`${m.kind}:${m.name}`} className="border-b border-rule/60 last:border-0">
              <td className="py-1.5 pe-3">
                {nameOf(m)} <span className="text-2xs text-ink-3">{m.kind}</span>
              </td>
              <td className="py-1.5 pe-3 text-end font-mono tabular-nums text-ink-2">{m.before}</td>
              <td className="py-1.5 pe-3 text-end font-mono tabular-nums text-ink-2">{m.now}</td>
              <td className="py-1.5 text-end font-mono font-medium tabular-nums">
                {m.now > m.before ? '+' : '−'}
                {Math.abs(m.now - m.before)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
