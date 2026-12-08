// Header card and summary cards shared by the report pages.
import { Link } from 'react-router-dom';

const cardCls = 'bg-surface-card rounded-lg p-4';

// Desktop columns match the card count so no card sits alone on its own row.
const STAT_COLS = { 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4', 5: 'md:grid-cols-3 lg:grid-cols-5' };

export function StatCards({ stats }) {
  const odd = stats.length % 2 === 1;
  return (
    <div className={`grid grid-cols-2 ${STAT_COLS[stats.length] || 'md:grid-cols-4'} gap-3 mb-4`}>
      {stats.map((s, i) => (
        // On mobile (2 columns) an odd last card spans the full row instead of sitting alone.
        <div key={s.label} className={`${cardCls} ${odd && i === stats.length - 1 ? 'col-span-2 md:col-span-1' : ''}`}>
          <div className="text-xs font-medium uppercase tracking-widest text-text-secondary">{s.label}</div>
          <div className="text-2xl font-bold text-text-primary mt-1 break-words">{s.value}</div>
        </div>
      ))}
    </div>
  );
}

export function Header({ title, subtitle, children }) {
  return (
    <div className="mb-4">
      <Link to="/reports" className="text-sm text-text-secondary hover:text-text-primary">← Reports</Link>
      <div className={`${cardCls} mt-2 flex flex-col md:flex-row md:items-center md:justify-between gap-3`}>
        <div>
          <h1 className="text-xl font-bold text-text-primary">{title}</h1>
          {subtitle && <p className="text-sm text-text-secondary">{subtitle}</p>}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">{children}</div>
      </div>
    </div>
  );
}
