const fmtMoney = (v) => `K${Number(v || 0).toLocaleString()}`;
const cell = (c, v) => (c.money ? fmtMoney(v) : (v ?? ''));

// md and up: a table with a sticky header. Below md: one block per row, headed by the
// mobilePrimary column, so nothing scrolls sideways at 375px.
export default function ResponsiveReportTable({ columns, rows, totals, emptyText = 'Nothing to show.', rowKey }) {
  if (!rows || rows.length === 0) {
    return (
      <div className="bg-surface-card border border-dashed border-border-dashed rounded-lg px-6 py-8 text-center text-sm text-text-secondary">
        {emptyText}
      </div>
    );
  }
  const primary = columns.find(c => c.mobilePrimary) || columns[0];
  const others = columns.filter(c => c !== primary && !c.hideOnMobile);
  const keyOf = (r, i) => (rowKey ? r[rowKey] : i);
  const th = 'text-xs font-medium uppercase tracking-widest text-text-secondary py-3 px-3 sticky top-0 bg-surface-card';

  return (
    <>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border-default">
              {columns.map(c => <th key={c.key} className={`${th} ${c.money ? 'text-right' : 'text-left'}`}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={keyOf(r, i)} className="border-b border-border-default h-[52px]">
                {columns.map(c => (
                  <td key={c.key} className={`px-3 text-text-primary ${c.money ? 'text-right tabular-nums' : ''} ${c.nowrap ? 'whitespace-nowrap' : ''}`}>{cell(c, r[c.key])}</td>
                ))}
              </tr>
            ))}
            {totals && (
              <tr className="font-bold h-[52px]">
                {columns.map((c, i) => (
                  <td key={c.key} className={`px-3 text-text-primary ${c.money ? 'text-right tabular-nums' : ''}`}>
                    {i === 0 ? 'Total' : (c.money && totals[c.key] !== undefined ? fmtMoney(totals[c.key]) : '')}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <ul className="md:hidden space-y-3">
        {rows.map((r, i) => (
          <li key={keyOf(r, i)} className="border-b border-border-default pb-3">
            <div className="font-semibold text-text-primary mb-1">{cell(primary, r[primary.key])}</div>
            <dl className="space-y-1">
              {others.map(c => (
                <div key={c.key} className="flex justify-between gap-3 text-sm">
                  <dt className="text-text-secondary">{c.label}</dt>
                  <dd className={`text-text-primary ${c.money ? 'text-right tabular-nums' : ''}`}>{cell(c, r[c.key])}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
        {totals && (
          <li className="pt-1">
            <div className="font-bold text-text-primary mb-1">Total</div>
            <dl className="space-y-1">
              {others.filter(c => c.money && totals[c.key] !== undefined).map(c => (
                <div key={c.key} className="flex justify-between gap-3 text-sm font-bold">
                  <dt className="text-text-secondary">{c.label}</dt>
                  <dd className="text-text-primary text-right tabular-nums">{fmtMoney(totals[c.key])}</dd>
                </div>
              ))}
            </dl>
          </li>
        )}
      </ul>
    </>
  );
}
