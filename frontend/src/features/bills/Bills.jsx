import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api, { errorMessage, toFormData, unwrap, fileUrl } from '../../services/api.js';
import { useFetch } from '../../hooks/useFetch.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { fmtDate, fmtDateTime, inr, label } from '../../utils/format.js';
import { Modal, ConfirmDialog } from '../../components/common/Modal.jsx';
import { Async, Field, Pagination, StatusBadge } from '../../components/common/ui.jsx';
import { FilePicker } from '../../components/common/Files.jsx';
import { required, positive, collect, checkFile, IMAGE_TYPES } from '../../utils/validators.js';
import PermanentDelete from '../projects/PermanentDelete.jsx';

const BILL_TYPES = [...IMAGE_TYPES, 'application/pdf'];
const CUSTOM_CATEGORY_VALUE = '__CUSTOM__';

export const BILL_CATEGORIES = ['Cement', 'Bricks', 'Steel', 'Sand', 'Aggregates', 'Tiles & Flooring', 'Electrical', 'Plumbing', 'Paint', 'Carpentry', 'Labour', 'Machinery & Equipment', 'Transport', 'Other'];

export const PAYMENT_MODES = [
  { value: 'CASH', label: 'Cash', ref: null, placeholder: 'Optional note' },
  { value: 'UPI', label: 'UPI', ref: 'UPI transaction ID', placeholder: 'UPI txn ID' },
  { value: 'CHEQUE', label: 'Cheque', ref: 'Cheque number', placeholder: 'Cheque no.' },
  { value: 'NET_BANKING', label: 'Net banking', ref: 'Transaction ID', placeholder: 'Txn ID' },
  { value: 'NEFT', label: 'NEFT', ref: 'UTR / transaction reference', placeholder: 'UTR / ref' },
  { value: 'RTGS', label: 'RTGS', ref: 'UTR / transaction reference', placeholder: 'UTR / ref' },
  { value: 'IMPS', label: 'IMPS', ref: 'Transaction reference', placeholder: 'Txn ref' },
  { value: 'OTHER', label: 'Other', ref: 'Reference number', placeholder: 'Ref / details' },
];

const EDITABLE_BY_PM = new Set(['PENDING_ADMIN_REVIEW', 'RESUBMITTED', 'CLARIFICATION_REQUIRED']);
const DELETABLE_BY_PM = new Set(['PENDING_ADMIN_REVIEW', 'CLARIFICATION_REQUIRED']);
const todayIso = () => new Date().toISOString().slice(0, 10);

const isImageFile = (name = '', mime = '') =>
  mime.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(name);

function mergeCategories(extra = []) {
  const seen = new Set();
  const out = [];
  for (const raw of [...BILL_CATEGORIES.filter((c) => c !== 'Other'), ...extra]) {
    const clean = String(raw || '').trim();
    const key = clean.toLowerCase();
    if (!clean || key === 'other' || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  out.push('Other');
  return out;
}

function useBillCategories() {
  const [categories, setCategories] = useState(BILL_CATEGORIES);
  const reload = useCallback(async () => {
    try {
      const res = await api.get('/bills/categories');
      const list = res?.data?.data;
      if (Array.isArray(list) && list.length) setCategories(mergeCategories(list));
    } catch {
      // Fallback silently to default categories if endpoint is unavailable.
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { categories, reload };
}

function resolveCategory(category, customCategory) {
  if (category === CUSTOM_CATEGORY_VALUE || category === 'Other') {
    const custom = String(customCategory || '').trim();
    return custom || (category === 'Other' ? 'Other' : '');
  }
  return String(category || '').trim();
}

function blankDraft(projectId) {
  return {
    projectId: projectId || '',
    vendorName: '',
    amount: '',
    billDate: todayIso(),
    description: '',
    paymentMode: '',
    paymentReference: '',
    category: '',
    customCategory: '',
    file: null,
  };
}

function draftFromBill(b, categories) {
  const existing = b.category || '';
  const known = !existing || categories.includes(existing);
  return {
    projectId: b.projectId || '',
    vendorName: b.vendorName || '',
    amount: b.amount ?? '',
    billDate: b.billDate ? String(b.billDate).slice(0, 10) : todayIso(),
    description: b.description || '',
    paymentMode: b.paymentMode || '',
    paymentReference: b.paymentReference || '',
    category: known ? existing : CUSTOM_CATEGORY_VALUE,
    customCategory: known ? '' : existing,
    file: null,
  };
}

/** Live camera capture modal with automatic fallback to native rear camera input. */
function CameraCaptureModal({ onClose, onCapture }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState('');
  const [captured, setCaptured] = useState(null); // { url, file }
  const [ready, setReady] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (captured) return undefined;
    if (!navigator?.mediaDevices?.getUserMedia) {
      setError('Live camera is not available in this browser. Use the device camera option below.');
      return undefined;
    }
    let cancelled = false;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((stream) => {
        if (cancelled) { for (const t of stream.getTracks()) t.stop(); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play?.().catch(() => {});
        }
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setError('Camera permission denied or unavailable. Use the device camera button below.');
      });
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [captured, stopStream]);

  useEffect(() => () => {
    stopStream();
    if (captured?.url && typeof URL?.revokeObjectURL === 'function') URL.revokeObjectURL(captured.url);
  }, [captured, stopStream]);

  const snap = () => {
    const video = videoRef.current;
    if (!video) return;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const file = new File([blob], `bill-photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
      const url = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
      stopStream();
      setCaptured({ file, url });
    }, 'image/jpeg', 0.88);
  };

  const handleNative = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      stopStream();
      onCapture(file);
    }
  };

  return (
    <Modal title="Capture bill photo" onClose={() => { stopStream(); onClose(); }}>
      <div className="stack">
        {error && <div className="alert">{error}</div>}
        {captured?.url ? (
          <div className="camera-box"><img src={captured.url} alt="Captured bill preview" /></div>
        ) : !error ? (
          <div className="camera-box"><video ref={videoRef} playsInline muted autoPlay /></div>
        ) : null}
        <div className="row between" style={{ flexWrap: 'wrap' }}>
          <label className="btn ghost sm" htmlFor="native-camera-fallback" style={{ margin: 0, cursor: 'pointer' }}>
            📷 Device camera / gallery
            <input id="native-camera-fallback" autoComplete="off" type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={handleNative} />
          </label>
          <div className="row">
            <button type="button" className="btn ghost" onClick={() => { stopStream(); onClose(); }}>Cancel</button>
            {captured ? (
              <>
                <button type="button" className="btn ghost" onClick={() => { setCaptured(null); setReady(false); setError(''); }}>Retake</button>
                <button type="button" className="btn action" onClick={() => onCapture(captured.file)}>Use photo</button>
              </>
            ) : !error ? (
              <button type="button" className="btn action" disabled={!ready} onClick={snap}>Capture photo</button>
            ) : null}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function BillFormModal({ projects, defaultProjectId, onClose, onDone }) {
  const toast = useToast();
  const { categories, reload: reloadCategories } = useBillCategories();
  const [f, setF] = useState({ projectId: defaultProjectId ?? projects[0]?.id ?? '', billDate: todayIso(), category: '', customCategory: '' });
  const [file, setFile] = useState([]);
  const [extra, setExtra] = useState([]);
  const [fileErr, setFileErr] = useState({});
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const showCustom = f.category === 'Other' || f.category === CUSTOM_CATEGORY_VALUE;

  const submit = async (e) => {
    e.preventDefault();
    const finalCategory = resolveCategory(f.category, f.customCategory);
    const found = collect({
      projectId: required(f.projectId, 'Project'),
      vendorName: required(f.vendorName, 'Item'),
      category: required(finalCategory, 'Category'),
      amount: positive(f.amount),
      billDate: required(f.billDate, 'Date'),
      dueDate: f.dueDate && f.dueDate < f.billDate ? 'Due date cannot be before bill date' : '',
    });
    setErrors(found);
    if (Object.keys(found).length || fileErr.file || fileErr.extra) return;
    setBusy(true);
    try {
      const payload = { ...f, category: finalCategory };
      delete payload.customCategory;
      await api.post('/bills', toFormData(payload, { file, attachments: extra }));
      toast.success('Bill submitted to Admin for review');
      reloadCategories();
      onDone();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <Modal title="Add bill / invoice" onClose={onClose} size="wide">
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Project" error={errors.projectId} htmlFor="b-proj"><select id="b-proj" value={f.projectId} onChange={set('projectId')}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Item / Vendor" error={errors.vendorName} htmlFor="b-vendor"><input autoComplete="off" id="b-vendor" onChange={set('vendorName')} /></Field>
          <Field label="Invoice number (optional)" htmlFor="b-inv"><input autoComplete="off" id="b-inv" onChange={set('invoiceNumber')} /></Field>
          <Field label="Category" error={errors.category} htmlFor="b-cat">
            <select id="b-cat" value={f.category} onChange={set('category')}>
              <option value="">Select category…</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {showCustom && (
              <input autoComplete="off" className="sheet-cat-custom" placeholder="Enter new category (optional)…" value={f.customCategory} onChange={set('customCategory')} />
            )}
          </Field>
          <Field label="Amount (₹)" error={errors.amount} htmlFor="b-amt"><input autoComplete="off" id="b-amt" type="number" min="0" step="0.01" onChange={set('amount')} /></Field>
          <Field label="Date" error={errors.billDate} htmlFor="b-date"><input autoComplete="off" id="b-date" type="date" value={f.billDate} onChange={set('billDate')} /></Field>
          <Field label="Mode of payment" htmlFor="b-mode">
            <select id="b-mode" value={f.paymentMode ?? ''} onChange={set('paymentMode')}>
              <option value="">Select mode…</option>
              {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </Field>
          <Field label="Payment details" htmlFor="b-ref"><input autoComplete="off" id="b-ref" onChange={set('paymentReference')} /></Field>
        </div>
        <Field label="NotePoint" htmlFor="b-desc"><textarea autoComplete="off" id="b-desc" rows={2} onChange={set('description')} /></Field>
        <div className="row" style={{ alignItems: 'flex-end', marginBottom: '.8rem' }}>
          <div style={{ flex: 1 }}>
            <FilePicker label="Upload image / PDF (optional)" name="bill-file" files={file} error={fileErr.file} onChange={(x, p) => { setFile(x); setFileErr((e) => ({ ...e, file: p })); }} />
          </div>
          <button type="button" className="btn ghost sm" style={{ marginBottom: '.8rem' }} onClick={() => setCameraOpen(true)}>📷 Camera</button>
        </div>
        <FilePicker label="Supporting documents (optional)" name="bill-extra" multiple max={5} files={extra} error={fileErr.extra} onChange={(x, p) => { setExtra(x); setFileErr((e) => ({ ...e, extra: p })); }} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn action" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button>
        </div>
      </form>
      {cameraOpen && (
        <CameraCaptureModal
          onClose={() => setCameraOpen(false)}
          onCapture={(img) => {
            const err = checkFile(img, BILL_TYPES);
            setFileErr((e) => ({ ...e, file: err }));
            if (!err) setFile([img]);
            setCameraOpen(false);
          }}
        />
      )}
    </Modal>
  );
}

/** Approve a bill: admin picks the payment mode; the reference field adapts to the mode. */
export function ApproveBillDialog({ title, subtitle, onCancel, onSubmit }) {
  const [mode, setMode] = useState('');
  const [reference, setReference] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const current = PAYMENT_MODES.find((m) => m.value === mode);
  const refError = current?.ref && reference.trim().length < 2 ? `${current.ref} is required` : '';
  const go = async (e) => {
    e.preventDefault();
    if (!mode || refError) return;
    setBusy(true);
    try { await onSubmit({ paymentMode: mode, paymentReference: reference.trim() || undefined, comment: comment.trim() || undefined }); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onCancel} size="small">
      <form onSubmit={go} noValidate>
        {subtitle && <p>{subtitle}</p>}
        <Field label="Mode of payment" htmlFor="pay-mode">
          <select id="pay-mode" value={mode} onChange={(e) => { setMode(e.target.value); setReference(''); }} autoFocus>
            <option value="">Select mode of payment…</option>
            {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </Field>
        {current?.ref && (
          <Field label={current.ref} error={reference && refError} htmlFor="pay-ref">
            <input id="pay-ref" autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        )}
        {mode === 'CASH' && <p className="small muted">No reference needed for cash.</p>}
        <Field label="Comment (optional)" htmlFor="pay-comment"><textarea autoComplete="off" id="pay-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn action" disabled={busy || !mode || !!refError}>{busy ? 'Approving…' : 'Approve'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ResubmitModal({ bill, onClose, onDone }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [file, setFile] = useState([]);
  const [fileErr, setFileErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault();
    if (note.trim().length < 2 || fileErr) return;
    setBusy(true);
    try { await api.post(`/bills/${bill.id}/resubmit`, toFormData({ note }, { file })); toast.success('Revised bill submitted'); onDone(); }
    catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Resubmit ${bill.invoiceNumber}`} onClose={onClose} size="small">
      <div className="alert" style={{ marginBottom: '.8rem' }}><strong>Admin asked:</strong> {bill.lastClarification}</div>
      <form onSubmit={go}>
        <Field label="Your response" htmlFor="rs-note"><textarea autoComplete="off" id="rs-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <FilePicker label="Revised document (optional)" name="rs-file" files={file} error={fileErr} onChange={(x, p) => { setFile(x); setFileErr(p); }} />
        <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn action" disabled={busy || note.trim().length < 2}>Resubmit</button></div>
      </form>
    </Modal>
  );
}

function HistoryModal({ bill, onClose }) {
  const { data, loading, error } = useFetch(() => unwrap(api.get(`/bills/${bill.id}/history`)), [bill.id]);
  return (
    <Modal title={`History — ${bill.vendorName} (${bill.invoiceNumber})`} onClose={onClose}>
      <Async loading={loading} error={error}>
        <h3>Details</h3>
        <div className="small stack" style={{ marginBottom: '1rem' }}>
          <div><strong>Item:</strong> {bill.vendorName} · <strong>Category:</strong> {bill.category || '—'} · <strong>Amount:</strong> {inr(bill.amount)}</div>
          <div><strong>Date:</strong> {fmtDate(bill.billDate)} · <strong>Payment:</strong> {bill.paymentMode ? `${label(bill.paymentMode)}${bill.paymentReference ? ` (${bill.paymentReference})` : ''}` : '—'}</div>
          {bill.description && <div><strong>NotePoint:</strong> {bill.description}</div>}
        </div>
        <h3>Versions</h3>
        {data?.versions.map((v) => (
          <div key={v.versionNo} className="small" style={{ marginBottom: '.4rem' }}>
            <strong>v{v.versionNo}</strong> · {inr(v.amount)} · {v.submittedByName} · {fmtDateTime(v.createdAt)}
            {v.fileId ? <> · <a href={fileUrl(v.fileId)} target="_blank" rel="noreferrer">{v.fileName}</a></> : <span className="muted"> · No media</span>}
            {v.note && <div className="muted">{v.note}</div>}
          </div>
        ))}
        <h3 style={{ marginTop: '1rem' }}>Review trail</h3>
        <div className="timeline">
          {data?.reviews.map((r) => (
            <div key={r.id} className="item small"><strong>{label(r.action)}</strong> by {r.actorName} <span className="muted">· {fmtDateTime(r.createdAt)} · v{r.versionNo}</span>
              {r.comment && <div>{r.comment}</div>}</div>
          ))}
        </div>
      </Async>
    </Modal>
  );
}

function MediaPreview({ fileId, fileName, directUrl, mimeType, localFile, onZoom }) {
  const [localPreview, setLocalPreview] = useState(null);
  useEffect(() => {
    if (!localFile || !localFile.type?.startsWith('image/') || typeof URL?.createObjectURL !== 'function') {
      setLocalPreview(null);
      return undefined;
    }
    const url = URL.createObjectURL(localFile);
    setLocalPreview(url);
    return () => URL.revokeObjectURL?.(url);
  }, [localFile]);

  if (localFile) {
    if (localPreview) {
      return <img className="sheet-thumb" src={localPreview} alt={localFile.name} title={`Preview: ${localFile.name}`} onClick={() => onZoom({ src: localPreview, alt: localFile.name })} />;
    }
    return <span className="sheet-pdf" title={localFile.name}>📄 PDF</span>;
  }

  if (!fileId) return <span className="muted small">—</span>;
  const src = fileUrl(fileId, false, directUrl);
  if (isImageFile(fileName, mimeType || '')) {
    return <img className="sheet-thumb" src={src} alt={fileName || 'Bill media'} loading="lazy" onClick={() => onZoom({ src, alt: fileName || 'Bill media' })} />;
  }
  return (
    <button
      type="button"
      className="sheet-pdf"
      title={`Preview ${fileName || 'PDF'}`}
      onClick={() => onZoom({ type: 'pdf', fileId, fileName, directUrl, mimeType })}
    >
      📄 PDF
    </button>
  );
}

function BillRowEditor({
  rowKey,
  isNew,
  showProject,
  projects,
  categories,
  draft,
  errors,
  busy,
  existingFile,
  firstInputRef,
  onChange,
  onFileChange,
  onOpenCamera,
  onSave,
  onCancel,
  onZoom,
}) {
  const modeInfo = PAYMENT_MODES.find((m) => m.value === draft.paymentMode);
  const inputIdPrefix = `bill-${rowKey}`;
  const showCustomCategory = draft.category === 'Other' || draft.category === CUSTOM_CATEGORY_VALUE;

  return (
    <tr className={isNew ? 'sheet-row-new' : 'sheet-row-editing'}>
      {showProject && (
        <td data-label="Project" className={errors.projectId ? 'sheet-cell-err cell-span' : 'cell-span'}>
          {isNew ? (
            <select aria-label="Project" value={draft.projectId} onChange={(e) => onChange('projectId', e.target.value)} disabled={busy}>
              <option value="">Project…</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : (
            <span className="small">{projects.find((p) => p.id === draft.projectId)?.name || '—'}</span>
          )}
          {errors.projectId && <div className="sheet-err">{errors.projectId}</div>}
        </td>
      )}
      <td data-label="Item" className={errors.vendorName ? 'sheet-cell-err cell-span' : 'cell-span'}>
        <input
          ref={firstInputRef}
          autoComplete="off"
          aria-label="Item"
          placeholder="e.g. Cement"
          value={draft.vendorName}
          disabled={busy}
          onChange={(e) => onChange('vendorName', e.target.value)}
        />
        {errors.vendorName && <div className="sheet-err">{errors.vendorName}</div>}
      </td>
      <td data-label="Amount" className={errors.amount ? 'sheet-cell-err' : ''}>
        <input
          autoComplete="off"
          aria-label="Amount"
          type="number"
          min="0"
          step="0.01"
          placeholder="0.00"
          value={draft.amount}
          disabled={busy}
          onChange={(e) => onChange('amount', e.target.value)}
        />
        {errors.amount && <div className="sheet-err">{errors.amount}</div>}
      </td>
      <td data-label="Date" className={errors.billDate ? 'sheet-cell-err' : ''}>
        <input
          autoComplete="off"
          aria-label="Date"
          type="date"
          value={draft.billDate}
          disabled={busy}
          onChange={(e) => onChange('billDate', e.target.value)}
        />
        {errors.billDate && <div className="sheet-err">{errors.billDate}</div>}
      </td>
      <td data-label="NotePoint" className="cell-span">
        <textarea
          autoComplete="off"
          aria-label="NotePoint"
          rows={2}
          placeholder="Notes / details…"
          value={draft.description}
          disabled={busy}
          onChange={(e) => onChange('description', e.target.value)}
        />
      </td>
      <td data-label="Mode of payment">
        <select
          aria-label="Mode of payment"
          value={draft.paymentMode}
          disabled={busy}
          onChange={(e) => onChange('paymentMode', e.target.value)}
        >
          <option value="">Mode…</option>
          {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      </td>
      <td data-label="Payment details">
        <input
          autoComplete="off"
          aria-label="Payment details"
          placeholder={modeInfo?.placeholder || 'Txn / details'}
          value={draft.paymentReference}
          disabled={busy}
          onChange={(e) => onChange('paymentReference', e.target.value)}
        />
      </td>
      <td data-label="Media" style={{ textAlign: 'center' }}>
        <MediaPreview
          fileId={existingFile?.id}
          fileName={existingFile?.name}
          directUrl={existingFile?.url}
          mimeType={existingFile?.mimeType}
          localFile={draft.file}
          onZoom={onZoom}
        />
      </td>
      <td data-label="Upload image" className={errors.file ? 'sheet-cell-err cell-span' : 'cell-span'}>
        <div className="sheet-upload-group">
          <label className="sheet-upload-btn" htmlFor={`${inputIdPrefix}-file`}>
            <span>↑ Upload</span>
            <input
              id={`${inputIdPrefix}-file`}
              autoComplete="off"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              style={{ display: 'none' }}
              disabled={busy}
              onChange={(e) => { onFileChange(e.target.files?.[0] || null); e.target.value = ''; }}
            />
          </label>
          <button
            type="button"
            className="sheet-upload-btn camera"
            disabled={busy}
            onClick={onOpenCamera}
          >
            📷 Camera
          </button>
        </div>
        {draft.file && (
          <div className="row" style={{ gap: '.25rem', marginTop: '.2rem', flexWrap: 'nowrap' }}>
            <span className="sheet-file-name" title={draft.file.name}>{draft.file.name}</span>
            <button type="button" className="btn sm ghost" style={{ padding: '0 .3rem', minHeight: 20, fontSize: '.7rem' }} onClick={() => onFileChange(null)} aria-label="Remove selected file">✕</button>
          </div>
        )}
        {!draft.file && !isNew && existingFile?.name && (
          <div className="sheet-file-name" style={{ marginTop: '.2rem' }} title={existingFile.name}>{existingFile.name}</div>
        )}
        {errors.file && <div className="sheet-err">{errors.file}</div>}
      </td>
      <td data-label="Category" className={errors.category ? 'sheet-cell-err' : ''}>
        <select
          aria-label="Category"
          value={draft.category}
          disabled={busy}
          onChange={(e) => {
            const val = e.target.value;
            onChange('category', val);
            if (val !== 'Other' && val !== CUSTOM_CATEGORY_VALUE) onChange('customCategory', '');
          }}
        >
          <option value="">Category…</option>
          {categories.filter((c) => c !== 'Other').map((c) => <option key={c} value={c}>{c}</option>)}
          <option value={CUSTOM_CATEGORY_VALUE}>Other (custom)…</option>
        </select>
        {showCustomCategory && (
          <input
            autoComplete="off"
            aria-label="Custom category"
            className="sheet-cat-custom"
            placeholder="New category…"
            value={draft.customCategory}
            disabled={busy}
            onChange={(e) => onChange('customCategory', e.target.value)}
          />
        )}
        {errors.category && <div className="sheet-err">{errors.category}</div>}
      </td>
      <td data-label="Menu" className="cell-actions">
        <div className="sheet-save-actions">
          <button type="button" className="btn sm action" disabled={busy} onClick={onSave}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn sm ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        </div>
      </td>
    </tr>
  );
}

function CrudMenu({ bill, role, currentUserId, onAction }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (e) => {
      if (btnRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onScroll = () => setOpen(false);
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const toggle = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const menuW = 185;
      const estimatedH = 220;
      const openUp = window.innerHeight - r.bottom < estimatedH && r.top > estimatedH;
      setPos({
        top: openUp ? Math.max(8, r.top - estimatedH) : r.bottom + 4,
        left: Math.max(8, Math.min(window.innerWidth - menuW - 8, r.right - menuW)),
      });
    }
    setOpen((v) => !v);
  };

  const isOwnerPm = role === 'PROJECT_MANAGER' && (!currentUserId || bill.submittedBy === currentUserId);
  const canEdit = (role === 'ADMIN' || isOwnerPm) && EDITABLE_BY_PM.has(bill.status);
  const canDeletePm = isOwnerPm && DELETABLE_BY_PM.has(bill.status);
  const fire = (type) => { setOpen(false); onAction(type, bill); };

  return (
    <>
      <button ref={btnRef} type="button" className="crud-trigger" aria-haspopup="menu" aria-expanded={open} aria-label={`Actions for ${bill.vendorName}`} onClick={toggle}>⋮</button>
      {open && (
        <div ref={menuRef} role="menu" className="crud-dropdown" style={{ top: pos.top, left: pos.left }}>
          <button type="button" role="menuitem" onClick={() => fire('history')}>View / History</button>
          {canEdit && <button type="button" role="menuitem" onClick={() => fire('edit')}>Edit row</button>}
          {role === 'PROJECT_MANAGER' && bill.status === 'CLARIFICATION_REQUIRED' && (
            <button type="button" role="menuitem" className="action" onClick={() => fire('resubmit')}>Respond / Resubmit</button>
          )}
          {role === 'ADMIN' && bill.status === 'PENDING_ADMIN_REVIEW' && (
            <>
              <div className="crud-sep" />
              <button type="button" role="menuitem" className="action" onClick={() => fire('approve')}>Approve</button>
              <button type="button" role="menuitem" onClick={() => fire('clarify')}>Request clarification</button>
              <button type="button" role="menuitem" className="danger" onClick={() => fire('reject')}>Reject</button>
            </>
          )}
          {role === 'ADMIN' && bill.status === 'APPROVED' && (
            <>
              <div className="crud-sep" />
              <button type="button" role="menuitem" className="action" onClick={() => fire('paid')}>Mark paid</button>
            </>
          )}
          {(canDeletePm || role === 'ADMIN') && (
            <>
              <div className="crud-sep" />
              <button type="button" role="menuitem" className="danger" onClick={() => fire(role === 'ADMIN' ? 'purge' : 'delete')}>Delete</button>
            </>
          )}
        </div>
      )}
    </>
  );
}

/** Responsive spreadsheet-style bills sheet (desktop/TV table, tablet/mobile cards). */
export function BillsTable({ role, params = {}, refreshKey = 0, projects = [], defaultProjectId, canAdd = false }) {
  const toast = useToast();
  const { user } = useAuth();
  const { categories, reload: reloadCategories } = useBillCategories();
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ category: '', vendor: '' });
  const [exporting, setExporting] = useState(false);
  const qs = new URLSearchParams({ page, limit: 20, ...Object.fromEntries(Object.entries({ ...params, ...filters }).filter(([, v]) => v)) }).toString();
  const { data, meta, loading, error, reload } = useFetch(() => unwrap(api.get(`/bills?${qs}`)), [qs, refreshKey]);
  const [dialog, setDialog] = useState(null); // {type, bill}
  const [zoom, setZoom] = useState(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState('');
  const [pdfPreviewLoading, setPdfPreviewLoading] = useState(false);
  const [pdfPreviewError, setPdfPreviewError] = useState('');
  const [pdfDownloading, setPdfDownloading] = useState(false);

  useEffect(() => {
    if (zoom?.type !== 'pdf' || !zoom.fileId) {
      setPdfPreviewUrl('');
      setPdfPreviewError('');
      setPdfPreviewLoading(false);
      return undefined;
    }
    let active = true;
    let objectUrl = '';
    setPdfPreviewLoading(true);
    setPdfPreviewError('');
    const fetchBlob = async () => {
      if (zoom.directUrl) {
        try {
          const direct = await fetch(zoom.directUrl);
          if (direct.ok) return await direct.blob();
        } catch {
          // fall back to API proxy
        }
      }
      const res = await api.get(`/files/${zoom.fileId}`, { responseType: 'blob' });
      return new Blob([res.data], { type: zoom.mimeType || 'application/pdf' });
    };
    fetchBlob()
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPdfPreviewUrl(objectUrl);
      })
      .catch((err) => {
        if (active) setPreviewErrorSafe(err);
      })
      .finally(() => {
        if (active) setPdfPreviewLoading(false);
      });
    function setPreviewErrorSafe(err) {
      setPdfPreviewError(errorMessage(err));
    }
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [zoom]);

  const downloadPdf = async (item) => {
    if (!item?.fileId) return;
    setPdfDownloading(true);
    try {
      let blob = null;
      if (item.directUrl) {
        try {
          const direct = await fetch(item.directUrl);
          if (direct.ok) blob = await direct.blob();
        } catch {
          // fall back to API proxy
        }
      }
      if (!blob) {
        const res = await api.get(`/files/${item.fileId}?download=1`, { responseType: 'blob' });
        blob = new Blob([res.data], { type: item.mimeType || 'application/pdf' });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.fileName || 'bill.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPdfDownloading(false);
    }
  };
  const [cameraTarget, setCameraTarget] = useState(null); // 'new' | bill.id

  const [newRow, setNewRow] = useState(null);
  const [newErrors, setNewErrors] = useState({});
  const [newBusy, setNewBusy] = useState(false);
  const newItemRef = useRef(null);

  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  const [editErrors, setEditErrors] = useState({});
  const [editBusy, setEditBusy] = useState(false);
  const editItemRef = useRef(null);

  const showProject = !params.projectId;
  const rows = data ?? [];
  const totalAmount = useMemo(() => rows.reduce((sum, b) => sum + Number(b.amount || 0), 0), [rows]);

  const startAddRow = () => {
    if (newRow) {
      newItemRef.current?.focus();
      return;
    }
    const targetProjectId = defaultProjectId || params.projectId || projects[0]?.id || '';
    setEditingId(null);
    setEditDraft(null);
    setEditErrors({});
    setNewErrors({});
    setNewRow(blankDraft(targetProjectId));
    setTimeout(() => newItemRef.current?.focus(), 0);
  };

  const validateDraft = (d, isNew) => {
    const fileError = d.file ? checkFile(d.file, BILL_TYPES) : '';
    const finalCategory = resolveCategory(d.category, d.customCategory);
    const catError = d.category === CUSTOM_CATEGORY_VALUE && !String(d.customCategory || '').trim()
      ? 'Enter category name'
      : required(finalCategory, 'Category');
    return collect({
      projectId: showProject && isNew ? required(d.projectId, 'Project') : '',
      vendorName: required(d.vendorName, 'Item'),
      amount: positive(d.amount),
      billDate: required(d.billDate, 'Date'),
      category: catError,
      file: fileError,
    });
  };

  const saveNewRow = async () => {
    const found = validateDraft(newRow, true);
    setNewErrors(found);
    if (Object.keys(found).length) return;
    setNewBusy(true);
    try {
      const payload = {
        projectId: newRow.projectId,
        vendorName: newRow.vendorName.trim(),
        amount: newRow.amount,
        billDate: newRow.billDate,
        category: resolveCategory(newRow.category, newRow.customCategory),
        ...(newRow.description.trim() ? { description: newRow.description.trim() } : {}),
        ...(newRow.paymentMode ? { paymentMode: newRow.paymentMode } : {}),
        ...(newRow.paymentReference.trim() ? { paymentReference: newRow.paymentReference.trim() } : {}),
      };
      if (newRow.file) {
        await api.post('/bills', toFormData(payload, { file: [newRow.file] }));
      } else {
        await api.post('/bills', payload);
      }
      toast.success('Bill row saved');
      setNewRow(null);
      setNewErrors({});
      reloadCategories();
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setNewBusy(false);
    }
  };

  const saveEditRow = async (bill) => {
    const found = validateDraft(editDraft, false);
    setEditErrors(found);
    if (Object.keys(found).length) return;
    setEditBusy(true);
    try {
      const payload = {
        vendorName: editDraft.vendorName.trim(),
        amount: editDraft.amount,
        billDate: editDraft.billDate,
        category: resolveCategory(editDraft.category, editDraft.customCategory),
        description: editDraft.description.trim(),
        paymentMode: editDraft.paymentMode,
        paymentReference: editDraft.paymentReference.trim(),
      };
      if (editDraft.file) {
        await api.patch(`/bills/${bill.id}`, toFormData(payload, { file: [editDraft.file] }));
      } else {
        await api.patch(`/bills/${bill.id}`, payload);
      }
      toast.success('Bill updated');
      setEditingId(null);
      setEditDraft(null);
      setEditErrors({});
      reloadCategories();
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setEditBusy(false);
    }
  };

  const handleMenuAction = (type, bill) => {
    if (type === 'edit') {
      setNewRow(null);
      setNewErrors({});
      setEditingId(bill.id);
      setEditDraft(draftFromBill(bill, categories));
      setEditErrors({});
      setTimeout(() => editItemRef.current?.focus(), 0);
      return;
    }
    if (type === 'approve') {
      run(`/bills/${bill.id}/approve`, {}, 'Bill approved');
      return;
    }
    setDialog({ type, bill });
  };

  const run = async (path, body, msg) => {
    try { await api.post(path, body); toast.success(msg); setDialog(null); reload(); } catch (e) { toast.error(errorMessage(e)); }
  };

  const deletePmBill = async (bill) => {
    try {
      await api.delete(`/bills/${bill.id}`);
      toast.success('Bill deleted');
      setDialog(null);
      reload();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const applyCameraFile = (file) => {
    const err = checkFile(file, BILL_TYPES);
    if (cameraTarget === 'new') {
      setNewErrors((cur) => ({ ...cur, file: err }));
      if (!err) setNewRow((cur) => (cur ? { ...cur, file } : cur));
    } else if (cameraTarget) {
      setEditErrors((cur) => ({ ...cur, file: err }));
      if (!err) setEditDraft((cur) => (cur ? { ...cur, file } : cur));
    }
    setCameraTarget(null);
  };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const exportQs = new URLSearchParams(
        Object.fromEntries(Object.entries({ ...params, ...filters }).filter(([, v]) => v)),
      ).toString();
      const res = await api.get(`/bills/export${exportQs ? `?${exportQs}` : ''}`, { responseType: 'blob' });
      const disposition = res?.headers?.['content-disposition'] || '';
      const matched = /filename="([^"]+)"/i.exec(disposition);
      const filename = matched?.[1] || `brightlook-bills-${todayIso()}.xlsx`;
      const blob = res.data instanceof Blob
        ? res.data
        : new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('Bills exported to Excel');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const canAddNow = canAdd && role === 'PROJECT_MANAGER' && (defaultProjectId || params.projectId || projects.length > 0);
  const showSheet = Boolean(newRow) || rows.length > 0;

  return (
    <div className="stack">
      <div className="sheet-toolbar">
        <div className="row">
          {canAddNow && (
            <button type="button" className="btn action" onClick={startAddRow}>+ Add</button>
          )}
          <select aria-label="Filter by category" value={filters.category} onChange={(e) => { setPage(1); setFilters({ ...filters, category: e.target.value }); }} style={{ width: 'auto', minWidth: 165 }}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {role === 'ADMIN' && (
            <input autoComplete="off" aria-label="Filter by item or vendor" placeholder="Item / Vendor…" value={filters.vendor} onChange={(e) => { setPage(1); setFilters({ ...filters, vendor: e.target.value }); }} style={{ maxWidth: 220 }} />
          )}
        </div>
        <div className="row">
          {rows.length > 0 && (
            <span className="small muted">Page total: <strong>{inr(totalAmount)}</strong></span>
          )}
          <button type="button" className="btn sm ghost" disabled={exporting} onClick={exportExcel}>
            {exporting ? 'Exporting…' : '↓ Export Excel'}
          </button>
        </div>
      </div>

      <Async loading={loading} error={error} onRetry={reload} empty={!showSheet} emptyText={filters.category ? `No bills in "${filters.category}".` : 'No bills yet. Click + Add to insert a row.'}>
        <div className="card sheet-card">
          <table className={`table sheet-table${showProject ? ' with-project' : ''}`}>
            <colgroup>
              {showProject && <col className="col-proj" />}
              <col className="col-item" />
              <col className="col-amt" />
              <col className="col-date" />
              <col className="col-note" />
              <col className="col-mode" />
              <col className="col-payref" />
              <col className="col-media" />
              <col className="col-upload" />
              <col className="col-cat" />
              <col className="col-menu" />
            </colgroup>
            <thead>
              <tr>
                {showProject && <th>Project</th>}
                <th>Item</th>
                <th className="right">Amount</th>
                <th>Date</th>
                <th>NotePoint</th>
                <th>Mode of payment</th>
                <th>Payment details</th>
                <th style={{ textAlign: 'center' }}>Media</th>
                <th>Upload image</th>
                <th>Category</th>
                <th style={{ textAlign: 'center' }}>Menu</th>
              </tr>
            </thead>
            <tbody>
              {newRow && (
                <BillRowEditor
                  rowKey="new"
                  isNew
                  showProject={showProject}
                  projects={projects}
                  categories={categories}
                  draft={newRow}
                  errors={newErrors}
                  busy={newBusy}
                  existingFile={null}
                  firstInputRef={newItemRef}
                  onChange={(k, v) => {
                    setNewRow((cur) => ({ ...cur, [k]: v }));
                    if (newErrors[k]) setNewErrors((cur) => ({ ...cur, [k]: '' }));
                  }}
                  onFileChange={(f) => {
                    const err = f ? checkFile(f, BILL_TYPES) : '';
                    setNewErrors((cur) => ({ ...cur, file: err }));
                    setNewRow((cur) => ({ ...cur, file: err ? null : f }));
                  }}
                  onOpenCamera={() => setCameraTarget('new')}
                  onSave={saveNewRow}
                  onCancel={() => { setNewRow(null); setNewErrors({}); }}
                  onZoom={setZoom}
                />
              )}
              {rows.map((b) => {
                if (editingId === b.id && editDraft) {
                  return (
                    <BillRowEditor
                      key={b.id}
                      rowKey={b.id}
                      isNew={false}
                      showProject={showProject}
                      projects={projects.length ? projects : [{ id: b.projectId, name: b.projectName }]}
                      categories={categories}
                      draft={editDraft}
                      errors={editErrors}
                      busy={editBusy}
                      existingFile={{ id: b.currentFileId, name: b.currentFileName, url: b.currentFileUrl, mimeType: b.currentFileMimeType }}
                      firstInputRef={editItemRef}
                      onChange={(k, v) => {
                        setEditDraft((cur) => ({ ...cur, [k]: v }));
                        if (editErrors[k]) setEditErrors((cur) => ({ ...cur, [k]: '' }));
                      }}
                      onFileChange={(f) => {
                        const err = f ? checkFile(f, BILL_TYPES) : '';
                        setEditErrors((cur) => ({ ...cur, file: err }));
                        setEditDraft((cur) => ({ ...cur, file: err ? null : f }));
                      }}
                      onOpenCamera={() => setCameraTarget(b.id)}
                      onSave={() => saveEditRow(b)}
                      onCancel={() => { setEditingId(null); setEditDraft(null); setEditErrors({}); }}
                      onZoom={setZoom}
                    />
                  );
                }
                const canQuickReplace = role === 'PROJECT_MANAGER' && (!user?.id || b.submittedBy === user.id) && EDITABLE_BY_PM.has(b.status);
                return (
                  <tr key={b.id}>
                    {showProject && <td data-label="Project" className="small">{b.projectName}</td>}
                    <td data-label="Item" className="cell-span">
                      <strong>{b.vendorName}</strong>
                      <div className="small muted" style={{ fontSize: '.72rem' }}>{b.invoiceNumber} · v{b.currentVersion}</div>
                    </td>
                    <td data-label="Amount" className="right"><strong>{inr(b.amount)}</strong></td>
                    <td data-label="Date">{fmtDate(b.billDate)}</td>
                    <td data-label="NotePoint" className="cell-span">
                      <div className="sheet-note small">{b.description || <span className="muted">—</span>}</div>
                      {b.status === 'CLARIFICATION_REQUIRED' && b.lastClarification && (
                        <div className="sheet-err" style={{ marginTop: '.2rem' }}>Admin: {b.lastClarification}</div>
                      )}
                    </td>
                    <td data-label="Mode of payment">
                      {b.paymentMode ? <span className="badge info">{label(b.paymentMode)}</span> : <span className="muted small">—</span>}
                    </td>
                    <td data-label="Payment details" className="small">{b.paymentReference || <span className="muted">—</span>}</td>
                    <td data-label="Media" style={{ textAlign: 'center' }}>
                      <MediaPreview
                        fileId={b.currentFileId}
                        fileName={b.currentFileName}
                        directUrl={b.currentFileUrl}
                        mimeType={b.currentFileMimeType}
                        onZoom={setZoom}
                      />
                    </td>
                    <td data-label="Upload image">
                      {canQuickReplace ? (
                        <button type="button" className="sheet-upload-btn" onClick={() => handleMenuAction('edit', b)}>
                          {b.currentFileId ? 'Replace' : '↑ Add'}
                        </button>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    <td data-label="Category">
                      {b.category ? <span className="badge">{b.category}</span> : <span className="muted small">—</span>}
                    </td>
                    <td data-label="Menu" className="cell-actions">
                      <div className="sheet-menu-cell">
                        <StatusBadge status={b.status} />
                        <CrudMenu bill={b} role={role} currentUserId={user?.id} onAction={handleMenuAction} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > 0 && (
            <div className="sheet-footer">
              <span className="muted">{meta?.total ?? rows.length} {(meta?.total ?? rows.length) === 1 ? 'row' : 'rows'}</span>
              <span>Total: <strong>{inr(totalAmount)}</strong></span>
            </div>
          )}
        </div>
        <Pagination meta={meta} onPage={setPage} />
      </Async>

      {cameraTarget && (
        <CameraCaptureModal onClose={() => setCameraTarget(null)} onCapture={applyCameraFile} />
      )}
      {zoom?.type === 'pdf' && (
        <Modal title={zoom.fileName || 'Bill PDF'} onClose={() => setZoom(null)} size="wide">
          <div className="stack">
            {pdfPreviewLoading ? (
              <p className="muted">Loading preview…</p>
            ) : pdfPreviewError ? (
              <p className="error-text">{pdfPreviewError}</p>
            ) : pdfPreviewUrl ? (
              <iframe
                src={pdfPreviewUrl}
                title={zoom.fileName || 'Bill PDF'}
                style={{ width: '100%', height: '70vh', border: '1px solid var(--border)', borderRadius: 'var(--radius)' }}
              />
            ) : null}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn action" disabled={pdfDownloading} onClick={() => downloadPdf(zoom)}>
                {pdfDownloading ? 'Downloading…' : 'Download'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {zoom && zoom.type !== 'pdf' && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={zoom.alt} onClick={() => setZoom(null)}>
          <button type="button" className="lightbox-close" aria-label="Close preview" onClick={() => setZoom(null)}>✕</button>
          <img src={zoom.src} alt={zoom.alt} onClick={(e) => e.stopPropagation()} />
        </div>
      )}
      {dialog?.type === 'purge' && <PermanentDelete kind="bill" id={dialog.bill.id} name={`${dialog.bill.vendorName} — ${dialog.bill.invoiceNumber}`} onCancel={() => setDialog(null)} onDeleted={() => { setDialog(null); reload(); }} />}
      {dialog?.type === 'delete' && (
        <ConfirmDialog title="Delete bill" danger confirmText="Delete"
          message={`Delete "${dialog.bill.vendorName}" (${inr(dialog.bill.amount)}) permanently? This cannot be undone.`}
          onCancel={() => setDialog(null)} onConfirm={() => deletePmBill(dialog.bill)} />
      )}
      {dialog?.type === 'history' && <HistoryModal bill={dialog.bill} onClose={() => setDialog(null)} />}
      {dialog?.type === 'resubmit' && <ResubmitModal bill={dialog.bill} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
      {['reject', 'clarify'].includes(dialog?.type) && (
        <ConfirmDialog title={`${label(dialog.type)} bill ${dialog.bill.invoiceNumber}`} message={`${dialog.bill.vendorName} — ${inr(dialog.bill.amount)}`} withComment commentRequired={dialog.type !== 'approve'}
          danger={dialog.type === 'reject'} confirmText={label(dialog.type)} onCancel={() => setDialog(null)}
          onConfirm={(comment) => run(`/bills/${dialog.bill.id}/${dialog.type === 'clarify' ? 'request-clarification' : dialog.type}`, { comment }, 'Bill updated')} />
      )}
      {dialog?.type === 'paid' && (
        <ConfirmDialog title="Mark bill as paid" confirmText="Mark paid" onCancel={() => setDialog(null)}
          message={`${dialog.bill.vendorName} — ${inr(dialog.bill.amount)} via ${label(dialog.bill.paymentMode)}${dialog.bill.paymentReference ? ` (${dialog.bill.paymentReference})` : ''}. Confirm the payment has been made?`}
          onConfirm={() => run(`/bills/${dialog.bill.id}/mark-paid`, {}, 'Bill marked as paid')} />
      )}
    </div>
  );
}
