import { lazy, Suspense, useState } from 'react';
import api, { unwrap } from '../../services/api.js';
import { useFetch } from '../../hooks/useFetch.js';
import { fmtDate, progressSplit } from '../../utils/format.js';
import { Async, ProgressLabel, Tabs, Spinner, ErrorState } from '../../components/common/ui.jsx';
import { PaymentSummary, ProjectBanner } from '../../components/cards/Cards.jsx';
import { SHOW_MATERIAL_AND_APPROVAL } from '../../features/projects/PostUpdateModal.jsx';
import StagesProgress from '../../features/stages/StagesProgress.jsx';

const DecisionsPanel = lazy(() => import('../../features/decisions/DecisionsPanel.jsx'));
const UpdatesFeed = lazy(() => import('../../features/projects/UpdatesFeed.jsx'));
const PostUpdateModal = lazy(() => import('../../features/projects/PostUpdateModal.jsx'));
const CalendarPanel = lazy(() => import('../../features/stages/CalendarPanel.jsx'));
const LedgerPanel = lazy(() => import('../../features/ledger/LedgerPanel.jsx'));
const PaymentsPanel = lazy(() => import('../../features/payments/PaymentsPanel.jsx'));
const DocumentsPanel = lazy(() => import('../../features/documents/DocumentsPanel.jsx'));
const BillsTable = lazy(() => import('../../features/bills/Bills.jsx').then((m) => ({ default: m.BillsTable })));

/** One project page for all roles: same structure, role decides which management controls appear and which requests run. */
export default function ProjectView({ projectId, role }) {
  const canManage = role === 'ADMIN' || role === 'PROJECT_MANAGER';
  const showPayments = role !== 'PROJECT_MANAGER';
  const project = useFetch(() => unwrap(api.get(`/projects/${projectId}`)), [projectId]);
  const decisions = useFetch(() => unwrap(api.get(`/projects/${projectId}/decisions?limit=50`)), [projectId], { enabled: canManage });
  const [page, setPage] = useState(1);
  const updates = useFetch(() => unwrap(api.get(`/projects/${projectId}/updates?page=${page}&limit=10`)), [projectId, page], { enabled: canManage });
  const [tab, setTab] = useState('overview');
  const [posting, setPosting] = useState(null);

  if (project.loading) return <Spinner />;
  if (project.error) return <ErrorState message={project.error} onRetry={project.reload} />;
  const p = project.data;
  const split = progressSplit(p.overallProgress);
  const tabs = [
    { key: 'overview', label: 'Overview' },
    ...(showPayments ? [{ key: 'payments', label: 'Payments' }] : []),
    ...(canManage ? [{ key: 'bills', label: 'Bills' }] : []),
    ...(role === 'ADMIN' ? [{ key: 'documents', label: 'Documents' }, { key: 'ledger', label: 'Ledger' }, { key: 'calendar', label: 'Calendar' }] : []),
  ];
  const refreshAll = () => {
    project.reload();
    if (canManage) {
      decisions.reload();
      updates.reload();
    }
  };

  return (
    <div className="stack">
      <ProjectBanner project={p} />
      {canManage && (
        <div className="row">
          <button className="btn action" onClick={() => setPosting('PROGRESS')}>Post progress update</button>
          {SHOW_MATERIAL_AND_APPROVAL && (
            <>
              <button className="btn ghost" onClick={() => setPosting('MATERIAL')}>Material update</button>
              <button className="btn ghost" onClick={() => setPosting('APPROVAL_REQUEST')}>Request approval</button>
            </>
          )}
        </div>
      )}
      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'overview' && (<>
        <div className="grid cols-2">
          <div className="card stack">
            <h2>Project progress</h2>
            <ProgressLabel name="Overall completion" value={p.overallProgress} />
            <div className="grid cols-3 small">
              <div><div className="muted">Completed</div><strong>{split.completed}%</strong></div>
              <div><div className="muted">Pending</div><strong>{split.pending}%</strong></div>
              <div><div className="muted">Status</div><strong>{p.status.replace('_', ' ')}</strong></div>
            </div>
            <div className="small muted">
              {p.startDate && `Started ${fmtDate(p.startDate)}`}{p.expectedCompletionDate && ` · Expected ${fmtDate(p.expectedCompletionDate)}`} · Code {p.projectCode}
            </div>
          </div>
          {showPayments && <div className="stack"><h2>Payment progress</h2><PaymentSummary payment={p.payment} /></div>}
        </div>
        <StagesProgress projectId={p.id} refreshKey={p.overallProgress} />
        {p.description && <div className="card"><h3>About this project</h3><p className="muted" style={{ margin: 0 }}>{p.description}</p></div>}

        {canManage && (
          <Suspense fallback={<Spinner />}>
            <Async loading={decisions.loading} error={decisions.error} onRetry={decisions.reload}>
              <DecisionsPanel decisions={decisions.data ?? []} role={role} reload={refreshAll} />
            </Async>

            <section className="stack">
              <h2>Site updates</h2>
              <Async loading={updates.loading} error={updates.error} onRetry={updates.reload}>
                <UpdatesFeed updates={updates.data ?? []} canDelete={role === 'ADMIN'} onChanged={updates.reload} />
                {updates.meta?.totalPages > 1 && (
                  <div className="row"><button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
                    <button className="btn ghost sm" disabled={page >= updates.meta.totalPages} onClick={() => setPage(page + 1)}>Older</button></div>
                )}
              </Async>
            </section>
          </Suspense>
        )}
      </>)}

      <Suspense fallback={<Spinner />}>
        {tab === 'payments' && showPayments && <PaymentsPanel project={p} role={role} onChanged={project.reload} />}
        {tab === 'bills' && (
          <BillsTable role={role} params={{ projectId }} projects={[p]} defaultProjectId={p.id} canAdd={role === 'PROJECT_MANAGER'} />
        )}
        {tab === 'documents' && role === 'ADMIN' && <DocumentsPanel projectId={p.id} role="ADMIN" />}
        {tab === 'ledger' && role === 'ADMIN' && <LedgerPanel projectId={p.id} />}
        {tab === 'calendar' && role === 'ADMIN' && <CalendarPanel projectId={p.id} onChanged={project.reload} />}
        {posting && <PostUpdateModal project={p} initialType={posting} onClose={() => setPosting(null)} onDone={() => { setPosting(null); refreshAll(); }} />}
      </Suspense>
    </div>
  );
}
