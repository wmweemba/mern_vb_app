import DownloadButtons from './DownloadButtons';
import { PRIMARY_BTN } from './buttonClasses';

export default function ReportCard({ title, description, summary, summaryClassName = 'text-text-primary', onView, viewLabel = 'View', onExcel, onPdf, busy }) {
  return (
    <div className="bg-surface-card rounded-lg p-4">
      <h2 className="text-base font-semibold text-text-primary">{title}</h2>
      {description && <p className="text-sm text-text-secondary mt-1">{description}</p>}
      {summary && <p className={`text-sm font-semibold mt-1 ${summaryClassName}`}>{summary}</p>}
      <div className="flex flex-wrap gap-2 mt-4">
        {onView && (
          <button type="button" className={`${PRIMARY_BTN} w-full sm:w-auto`} onClick={onView} disabled={!!busy}>
            {viewLabel}
          </button>
        )}
        <DownloadButtons onExcel={onExcel} onPdf={onPdf} busy={busy} className="w-full sm:w-auto" />
      </div>
    </div>
  );
}
