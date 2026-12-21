import { useEffect, useState } from 'react';
import api, { errorMessage, fileUrl, toFormData, unwrap } from '../../services/api.js';
import { useFetch } from '../../hooks/useFetch.js';
import { useToast } from '../../context/ToastContext.jsx';
import { fmtDateTime } from '../../utils/format.js';
import { Modal, ConfirmDialog } from '../../components/common/Modal.jsx';
import { Async, Field } from '../../components/common/ui.jsx';
import { checkFile, collect, IMAGE_TYPES, required } from '../../utils/validators.js';

export const DOC_TYPES = [
  { value: 'MAIN_QUOTATION', label: 'Main Quotation', tone: 'info' },
  { value: 'UPDATED_QUOTATION', label: 'Updated Quotation', tone: 'warn' },
  { value: 'EXTRA_WORK_DOC', label: 'Extra Work Doc', tone: 'action' },
  { value: 'OTHER', label: 'Other', tone: '' },
];

const DOC_MAP = Object.fromEntries(DOC_TYPES.map((d) => [d.value, d]));
const DOC_ALLOWED_MIMES = [
  ...IMAGE_TYPES,
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

function checkDocFile(file) {
  if (!file) return 'Select a file to upload';
  const ext = file.name?.split('.').pop()?.toLowerCase() || '';
  if (ext === 'docx' || ext === 'xlsx') {
    if (file.size > 10 * 1024 * 1024) return `${file.name}: larger than 10 MB`;
    return '';
  }
  return checkFile(file, DOC_ALLOWED_MIMES);
}

function fmtSize(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function UploadDocumentModal({ projectId, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ docType: 'MAIN_QUOTATION', title: '', notes: '' });
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const found = collect({
      docType: required(f.docType, 'Document type'),
      title: required(f.title, 'Title'),
      file: checkDocFile(file),
    });
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await api.post(`/projects/${projectId}/documents`, toFormData(f, { file: [file] }));
      toast.success('Document uploaded');
      onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Upload project document" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Document type" error={errors.docType} htmlFor="doc-type">
            <select id="doc-type" value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })}>
              {DOC_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          <Field label="Title" error={errors.title} htmlFor="doc-title">
            <input
              id="doc-title"
              autoComplete="off"
              placeholder="e.g. Ground Floor Main Quotation"
              value={f.title}
              onChange={(e) => setF({ ...f, title: e.target.value })}
            />
          </Field>
        </div>
        <Field label="Notes (optional)" htmlFor="doc-notes">
          <textarea
            id="doc-notes"
            autoComplete="off"
            rows={2}
            placeholder="Brief description of what changed or is included…"
            value={f.notes}
            onChange={(e) => setF({ ...f, notes: e.target.value })}
          />
        </Field>
        <Field label="File (PDF, Word .docx, Excel .xlsx, or image)" error={errors.file} htmlFor="doc-file">
          <input
            id="doc-file"
            autoComplete="off"
            type="file"
            accept=".pdf,.docx,.xlsx,image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const picked = e.target.files?.[0] || null;
              setFile(picked);
              setErrors((cur) => ({ ...cur, file: picked ? checkDocFile(picked) : '' }));
            }}
          />
        </Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn action" disabled={busy}>{busy ? 'Uploading…' : 'Upload document'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Shared Documents panel: Admin uploads/deletes Quotations & Extra Work docs; Customers & PMs view/download. */
export default function DocumentsPanel({ projectId, role }) {
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  const [previewing, setPreviewing] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const { data, loading, error, reload } = useFetch(
    () => unwrap(api.get(`/projects/${projectId}/documents`)),
    [projectId],
  );
  const docs = data ?? [];
  const canManage = role === 'ADMIN';

  useEffect(() => {
    if (!previewing) {
      setPreviewUrl('');
      setPreviewError('');
      setPreviewLoading(false);
      return undefined;
    }
    const canInline = previewing.mimeType?.startsWith('image/') || previewing.mimeType === 'application/pdf';
    if (!canInline) return undefined;
    let active = true;
    let objectUrl = '';
    setPreviewLoading(true);
    setPreviewError('');
    const fetchBlob = async () => {
      if (previewing.fileUrl) {
        try {
          const direct = await fetch(previewing.fileUrl);
          if (direct.ok) return await direct.blob();
        } catch {
          // fall back to API proxy
        }
      }
      const res = await api.get(`/files/${previewing.fileId}`, { responseType: 'blob' });
      return new Blob([res.data], { type: previewing.mimeType || res.data?.type || 'application/octet-stream' });
    };
    fetchBlob()
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
      })
      .catch((err) => {
        if (active) setPreviewError(errorMessage(err));
      })
      .finally(() => {
        if (active) setPreviewLoading(false);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewing]);

  const downloadDoc = async (doc) => {
    setDownloadingId(doc.id);
    try {
      let blob = null;
      if (doc.fileUrl) {
        try {
          const direct = await fetch(doc.fileUrl);
          if (direct.ok) blob = await direct.blob();
        } catch {
          // fall back to API proxy
        }
      }
      if (!blob) {
        const res = await api.get(`/files/${doc.fileId}?download=1`, { responseType: 'blob' });
        blob = new Blob([res.data], { type: doc.mimeType || res.data?.type || 'application/octet-stream' });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName || doc.title || 'document';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDownloadingId(null);
    }
  };

  const confirmDelete = async () => {
    try {
      await api.delete(`/projects/${projectId}/documents/${deleting.id}`);
      toast.success('Document deleted');
      setDeleting(null);
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
      setDeleting(null);
    }
  };

  return (
    <div className="stack">
      <div className="row between">
        <h2 style={{ margin: 0 }}>Documents</h2>
        {canManage && (
          <button type="button" className="btn action" onClick={() => setUploading(true)}>+ Upload document</button>
        )}
      </div>

      <Async loading={loading} error={error} onRetry={reload} empty={docs.length === 0} emptyText="No documents uploaded yet">
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table className="table" aria-label="Project documents">
            <thead>
              <tr>
                <th>Type</th>
                <th>Document</th>
                <th>Uploaded</th>
                <th>File</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => {
                const meta = DOC_MAP[d.docType] ?? { label: d.docType, tone: '' };
                const viewHref = fileUrl(d.fileId, false, d.fileUrl);
                const downloadHref = fileUrl(d.fileId, true);
                return (
                  <tr key={d.id}>
                    <td><span className={`badge ${meta.tone}`}>{meta.label}</span></td>
                    <td>
                      <strong>{d.title}</strong>
                      {d.notes && <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{d.notes}</div>}
                    </td>
                    <td className="small" style={{ whiteSpace: 'nowrap' }}>
                      <div>{fmtDateTime(d.createdAt)}</div>
                      {d.uploadedByName && <div className="muted">by {d.uploadedByName}</div>}
                    </td>
                    <td className="small">
                      <div>{d.fileName}</div>
                      {d.fileSize > 0 && <div className="muted">{fmtSize(d.fileSize)}</div>}
                    </td>
                    <td>
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <button type="button" className="btn sm ghost" onClick={() => setPreviewing(d)}>Preview</button>
                        <button type="button" className="btn sm" disabled={downloadingId === d.id} onClick={() => downloadDoc(d)}>
                          {downloadingId === d.id ? 'Downloading…' : 'Download'}
                        </button>
                        {canManage && (
                          <button type="button" className="btn sm danger" onClick={() => setDeleting(d)}>Delete</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Async>

      {previewing && (
        <Modal title={previewing.title} onClose={() => setPreviewing(null)} size="wide">
          <div className="stack">
            {previewLoading ? (
              <p className="muted">Loading preview…</p>
            ) : previewError ? (
              <p className="error-text">{previewError}</p>
            ) : previewing.mimeType?.startsWith('image/') && previewUrl ? (
              <img
                src={previewUrl}
                alt={previewing.title}
                style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 'var(--radius)' }}
              />
            ) : previewing.mimeType === 'application/pdf' && previewUrl ? (
              <iframe
                src={previewUrl}
                title={previewing.title}
                style={{ width: '100%', height: '70vh', border: '1px solid var(--border)', borderRadius: 'var(--radius)' }}
              />
            ) : (
              <p className="muted">Inline preview is not available for {previewing.fileName}. Use Download below to open it.</p>
            )}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <a className="btn ghost" href={fileUrl(previewing.fileId, false, previewing.fileUrl)} target="_blank" rel="noreferrer">Open in new tab</a>
              <button type="button" className="btn action" disabled={downloadingId === previewing.id} onClick={() => downloadDoc(previewing)}>
                {downloadingId === previewing.id ? 'Downloading…' : 'Download'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {uploading && (
        <UploadDocumentModal
          projectId={projectId}
          onClose={() => setUploading(false)}
          onDone={() => { setUploading(false); reload(); }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete document"
          danger
          confirmText="Delete"
          message={`Delete "${deleting.title}" (${deleting.fileName}) permanently?`}
          onCancel={() => setDeleting(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}
