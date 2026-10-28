import { ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Download, Paperclip, Trash2 } from 'lucide-react';
import EmptyState from '../ui/EmptyState';
import Spinner from '../ui/Spinner';
import { errorMessage, filesApi } from '../../lib/api';
import { isOpsRole, canRespond, useAuth } from '../../lib/auth';
import type { FileRecord } from '../../types';

const ACCEPT = '.md,.markdown,.txt,.log,.json,.yaml,.yml,.csv,.pdf,.png,.jpg,.jpeg,.gif,.webp';
const TEXT_TYPES = /^(text\/|application\/(json|yaml|x-yaml))/;
const DOC_TYPES = ['RUNBOOK', 'POSTMORTEM', 'TROUBLESHOOTING', 'SERVICE_DOCUMENTATION', 'ARCHITECTURE', 'INCIDENT_HISTORY', 'OTHER'];

export function formatSize(bytes: number | null | undefined) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Upload/list/download/delete for files, optionally scoped to one incident.
 * Owners/admins can index text files into the AI knowledge base.
 */
export default function AttachmentsPanel({ incidentId, title = 'Attachments' }: { incidentId?: string; title?: string }) {
  const { user } = useAuth();
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [docType, setDocType] = useState('RUNBOOK');
  const input = useRef<HTMLInputElement>(null);
  const canUpload = canRespond(user?.role);
  const canIndex = isOpsRole(user?.role);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setFiles(await filesApi.list(incidentId));
      setError('');
    } catch (e) {
      setError(errorMessage(e, 'Could not load files'));
    } finally {
      setLoading(false);
    }
  }, [incidentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const onPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setError('Files must be 20 MB or smaller.');
      return;
    }
    setError('');
    setNotice('');
    setProgress(0);
    try {
      await filesApi.upload(file, incidentId, setProgress);
      setNotice(`Uploaded ${file.name}.`);
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Upload failed'));
    } finally {
      setProgress(null);
    }
  };

  const remove = async (file: FileRecord) => {
    if (!window.confirm(`Delete ${file.fileName}? This also removes it from the knowledge base.`)) return;
    try {
      await filesApi.remove(file.id);
      setFiles((prev) => prev.filter((f) => f.id !== file.id));
    } catch (e) {
      setError(errorMessage(e, 'Could not delete file'));
    }
  };

  const index = async (file: FileRecord) => {
    setError('');
    setNotice('');
    try {
      const result = await filesApi.indexKnowledge(file.id, docType);
      if (result.status !== 'SUCCESS') throw new Error(result.message ?? `Indexing returned ${result.status}`);
      setNotice(
        `Indexed ${file.fileName} (${result.chunks ?? 0} chunks, ${result.retrieval === 'hybrid' ? 'keyword + semantic' : 'keyword'} search).`
      );
    } catch (e) {
      setError(errorMessage(e, 'Could not index file'));
    }
  };

  return (
    <section className="card card-pad" aria-label={title}>
      <div className="toolbar-row" style={{ marginBottom: 12 }}>
        <h2 className="section-title" style={{ fontSize: 14, margin: 0 }}>
          {title}
        </h2>
        <span className="spacer" />
        {canIndex ? (
          <select className="select select-sm" value={docType} onChange={(e) => setDocType(e.target.value)} aria-label="Knowledge document type">
            {DOC_TYPES.map((t) => (
              <option key={t} value={t}>
                {t.replace(/_/g, ' ').toLowerCase()}
              </option>
            ))}
          </select>
        ) : null}
        {canUpload ? (
          <>
            <input ref={input} type="file" accept={ACCEPT} hidden onChange={onPick} />
            <button className="btn btn-secondary btn-sm" onClick={() => input.current?.click()} disabled={progress !== null}>
              <Paperclip size={14} /> {progress !== null ? `Uploading ${progress}%` : 'Upload'}
            </button>
          </>
        ) : null}
      </div>

      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="info-banner" role="status">
          {notice}
        </div>
      ) : null}

      {loading ? (
        <Spinner />
      ) : files.length === 0 ? (
        <EmptyState title="No files yet" hint="Logs, screenshots, runbooks, and postmortems (up to 20 MB)." />
      ) : (
        <ul className="file-list">
          {files.map((f) => (
            <li key={f.id} className="file-row">
              <div style={{ minWidth: 0 }}>
                <div className="file-name">{f.fileName}</div>
                <div className="metric-hint">
                  {f.contentType} · {formatSize(f.sizeBytes)} · {new Date(f.createdAt).toLocaleString()}
                </div>
              </div>
              <div className="file-actions">
                {canIndex && TEXT_TYPES.test(f.contentType) ? (
                  <button className="icon-btn" onClick={() => index(f)} aria-label={`Add ${f.fileName} to knowledge base`} title="Add to AI knowledge base">
                    <BookOpen size={16} />
                  </button>
                ) : null}
                <button
                  className="icon-btn"
                  onClick={() => filesApi.download(f).catch((e) => setError(errorMessage(e, 'Download failed')))}
                  aria-label={`Download ${f.fileName}`}
                >
                  <Download size={16} />
                </button>
                {canUpload ? (
                  <button className="icon-btn" onClick={() => remove(f)} aria-label={`Delete ${f.fileName}`}>
                    <Trash2 size={16} />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
