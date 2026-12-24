import { useState } from 'react';
import { Download, RotateCcw, Upload, X } from 'lucide-react';
import { useAppContext } from '../context/AppContext';

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
}

export function BackupModal({ open, onClose }: BackupModalProps) {
  const { exportProgress, importProgress, resetProgress } = useAppContext();
  const [importText, setImportText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleDownload = async () => {
    setErrorMsg(null);
    const json = await exportProgress();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'de-cookbook-progress.json';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Progress JSON downloaded.');
  };

  const handleImport = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await importProgress(importText);
      setImportText('');
      setStatusMsg('Progress imported successfully.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid progress JSON.');
    }
  };

  const handleReset = async () => {
    setErrorMsg(null);
    await resetProgress();
    setStatusMsg('All progress cleared.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--bg-backdrop)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Study Progress Backup"
        className="wb-modal max-w-lg w-full p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Study Progress Backup
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Export or restore your reviewed lessons, solved labs, drills, and saved items.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close backup modal"
            className="wb-btn-ghost p-1.5 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleDownload()}
            className="wb-btn-primary h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
          >
            <Download size={14} />
            <span>Export JSON</span>
          </button>

          <button
            type="button"
            onClick={() => void handleReset()}
            className="wb-btn-secondary h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
            style={{ color: 'var(--accent-error)' }}
          >
            <RotateCcw size={14} />
            <span>Reset all</span>
          </button>
        </div>

        <div className="space-y-2 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <label
            htmlFor="progress-import-json"
            className="block text-xs font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            Import progress JSON
          </label>
          <textarea
            id="progress-import-json"
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Paste exported JSON here..."
            className="w-full rounded-lg p-3 text-xs font-mono border focus:outline-none"
            style={{
              backgroundColor: 'var(--bg-code)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="button"
            onClick={() => void handleImport()}
            disabled={!importText.trim()}
            className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
            style={{ color: 'var(--accent-primary)' }}
          >
            <Upload size={14} />
            <span>Import JSON</span>
          </button>
        </div>

        {statusMsg && (
          <div
            className="text-xs px-3 py-2 rounded-md"
            style={{
              backgroundColor: 'var(--accent-success-tint)',
              color: 'var(--accent-success)',
            }}
          >
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div
            className="text-xs px-3 py-2 rounded-md"
            style={{
              backgroundColor: 'var(--accent-error-tint)',
              color: 'var(--accent-error)',
            }}
          >
            {errorMsg}
          </div>
        )}
      </div>
    </div>
  );
}
