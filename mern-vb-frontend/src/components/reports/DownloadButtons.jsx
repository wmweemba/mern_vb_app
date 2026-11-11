import { FileSpreadsheet, FileText } from 'lucide-react';
import { GHOST_BTN } from './buttonClasses';

// Excel and PDF ghost pills with icons. Always rendered inside a white card (never
// directly on the beige page, where the ghost border disappears).
export default function DownloadButtons({ onExcel, onPdf, busy, className = '' }) {
  return (
    <div className={`flex gap-2 ${className}`}>
      {onExcel && (
        <button type="button" className={`${GHOST_BTN} flex-1 sm:flex-none`} onClick={onExcel} disabled={!!busy}>
          <FileSpreadsheet size={18} aria-hidden="true" />
          {busy === 'excel' ? 'Preparing…' : 'Excel'}
        </button>
      )}
      {onPdf && (
        <button type="button" className={`${GHOST_BTN} flex-1 sm:flex-none`} onClick={onPdf} disabled={!!busy}>
          <FileText size={18} aria-hidden="true" />
          {busy === 'pdf' ? 'Preparing…' : 'PDF'}
        </button>
      )}
    </div>
  );
}
