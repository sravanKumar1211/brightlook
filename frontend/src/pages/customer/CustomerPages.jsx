import { useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import api, { unwrap } from '../../services/api.js';
import { useFetch } from '../../hooks/useFetch.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { fmtDate, label } from '../../utils/format.js';
import { Async, ProgressLabel, StatusBadge, Pagination, Spinner, ErrorState } from '../../components/common/ui.jsx';
import { ProjectBanner } from '../../components/cards/Cards.jsx';
import { AttachmentGallery } from '../../components/common/Files.jsx';
import PaymentsPanel from '../../features/payments/PaymentsPanel.jsx';
import StagesProgress from '../../features/stages/StagesProgress.jsx';
import DocumentsPanel from '../../features/documents/DocumentsPanel.jsx';
import ProjectView from '../shared/ProjectView.jsx';

function useCustomerProjects() {
  const { data, loading, error, reload } = useFetch(() => unwrap(api.get('/customer/dashboard')), []);
  const [selected, setSelected] = useState(null);
  const projects = data?.projects ?? [];
  const currentId = selected ?? projects[0]?.id ?? null;
  const currentProject = projects.find((p) => p.id === currentId) ?? null;
  return { projects, currentId, currentProject, setSelected, loading, error, reload };
}

function ProjectPicker({ projects, currentId, onSelect }) {
  if (projects.length <= 1) return null;
  return (
    <div className="row" role="tablist" aria-label="Your projects">
      {projects.map((p) => (
        <button key={p.id} role="tab" aria-selected={currentId === p.id} className={`btn sm ${currentId === p.id ? '' : 'ghost'}`} onClick={() => onSelect(p.id)}>
          {p.name}{p.pendingDecisions > 0 && ` (${p.pendingDecisions})`}
        </button>
      ))}
    </div>
  );
}

function SiteUpdateSubTabs() {
  return (
    <nav className="side-subtabs" aria-label="Site Updates sections">
      <NavLink to="/customer/site-updates/stages">Stages</NavLink>
      <NavLink to="/customer/site-updates/daily-updates">Daily Updates</NavLink>
    </nav>
  );
}

function CustomerSinglePageDashboard({ projectId }) {
  const project = useFetch(() => unwrap(api.get(`/projects/${projectId}`)), [projectId]);
  const stages = useFetch(() => unwrap(api.get(`/projects/${projectId}/stages`)), [projectId]);
  const updates = useFetch(() => unwrap(api.get(`/projects/${projectId}/updates?limit=10`)), [projectId]);

  if (project.loading) return <Spinner />;
  if (project.error) return <ErrorState message={project.error} onRetry={project.reload} />;
  const p = project.data;
  const stageList = stages.data?.stages ?? [];
  const completedCount = stageList.filter((s) => s.status === 'COMPLETED').length;
  const pendingCount = stageList.length - completedCount;
  const currentStage = stageList.find((s) => s.status !== 'COMPLETED');
  const updateList = updates.data ?? [];

  return (
    <div className="stack">
      <ProjectBanner project={p} />

      <section className="card stack" aria-label="Project timeline">
        <h2 style={{ margin: 0 }}>Project Timeline</h2>
        <div className="timeline-stack">
          <div className="timeline-item">
            <span className="small muted">Start Date</span>
            <strong>{p.startDate ? fmtDate(p.startDate) : '—'}</strong>
          </div>
          <div className="timeline-item">
            <span className="small muted">Expected Completion Date</span>
            <strong>{p.expectedCompletionDate ? fmtDate(p.expectedCompletionDate) : '—'}</strong>
          </div>
        </div>
      </section>

      <section className="card stack" aria-label="Project progress">
        <h2 style={{ margin: 0 }}>Project Progress</h2>
        <ProgressLabel name="Overall completion" value={p.overallProgress} />
        <div className="grid cols-3 small">
          <div>
            <div className="muted">Current stage</div>
            <strong>{currentStage ? currentStage.name : (stageList.length ? 'All stages completed' : '—')}</strong>
          </div>
          <div>
            <div className="muted">Completed stages</div>
            <strong>{completedCount}</strong>
          </div>
          <div>
            <div className="muted">Pending stages</div>
            <strong>{pendingCount}</strong>
          </div>
        </div>
      </section>

      <StagesProgress projectId={p.id} refreshKey={p.overallProgress} role="CUSTOMER" />

      <section className="stack" aria-label="Payments">
        <h2 style={{ margin: 0 }}>Payments</h2>
        <PaymentsPanel project={p} role="CUSTOMER" showInvoice={false} onChanged={project.reload} />
      </section>

      <section className="card stack" aria-label="Site updates">
        <h2 style={{ margin: 0 }}>Site Updates</h2>
        <Async loading={updates.loading} error={updates.error} onRetry={updates.reload} empty={updateList.length === 0} emptyText="No site updates posted yet">
          <div className="stack">
            {updateList.map((u) => (
              <article key={u.id} className="card flat" style={{ padding: '.85rem' }}>
                <div className="row between" style={{ gap: '.5rem', flexWrap: 'wrap' }}>
                  <strong>{updateRemarkLabel(u)}</strong>
                  {updateStatusCell(u)}
                </div>
                <div className="small muted" style={{ marginTop: '.2rem' }}>{fmtDate(u.updateDate)}</div>
                {u.files?.length > 0 && (
                  <div style={{ marginTop: '.6rem' }}>
                    <AttachmentGallery files={u.files} />
                  </div>
                )}
              </article>
            ))}
          </div>
        </Async>
      </section>

      <section className="stack" aria-label="Documents">
        <DocumentsPanel projectId={p.id} role="CUSTOMER" />
      </section>
    </div>
  );
}

export function CustomerDashboard() {
  const { user } = useAuth();
  const { projects, currentId, setSelected, loading, error, reload } = useCustomerProjects();
  return (
    <div className="stack">
      <div><h1>Welcome, {user.fullName}</h1><p className="muted">Follow your home’s progress, updates, payments and documents in one place.</p></div>
      <Async loading={loading} error={error} onRetry={reload} empty={projects.length === 0} emptyText="No projects are assigned to you yet">
        <ProjectPicker projects={projects} currentId={currentId} onSelect={setSelected} />
        {currentId && <CustomerSinglePageDashboard key={currentId} projectId={currentId} />}
      </Async>
    </div>
  );
}

function CustomerPaymentsContent({ projectId }) {
  const project = useFetch(() => unwrap(api.get(`/projects/${projectId}`)), [projectId]);
  return (
    <Async loading={project.loading} error={project.error} onRetry={project.reload}>
      {project.data && <PaymentsPanel project={project.data} role="CUSTOMER" showInvoice={false} onChanged={project.reload} />}
    </Async>
  );
}

export function CustomerPayments() {
  const { projects, currentId, setSelected, loading, error, reload } = useCustomerProjects();
  return (
    <div className="stack">
      <div><h1>Payments</h1><p className="muted">Track your agreed contract amount, payments received, and outstanding balance.</p></div>
      <Async loading={loading} error={error} onRetry={reload} empty={projects.length === 0} emptyText="No projects are assigned to you yet">
        <ProjectPicker projects={projects} currentId={currentId} onSelect={setSelected} />
        {currentId && <CustomerPaymentsContent key={currentId} projectId={currentId} />}
      </Async>
    </div>
  );
}

export function CustomerStages() {
  const { projects, currentId, setSelected, loading, error, reload } = useCustomerProjects();
  return (
    <div className="stack">
      <div><h1>Stages</h1><p className="muted">Construction stages configured by your builder admin and their estimated days.</p></div>
      <SiteUpdateSubTabs />
      <Async loading={loading} error={error} onRetry={reload} empty={projects.length === 0} emptyText="No projects are assigned to you yet">
        <ProjectPicker projects={projects} currentId={currentId} onSelect={setSelected} />
        {currentId && <StagesProgress key={currentId} projectId={currentId} showEmpty />}
      </Async>
    </div>
  );
}

function updateStatusCell(u) {
  if (u.updateType === 'MATERIAL' && u.deliveryStatus) {
    return <StatusBadge status={u.deliveryStatus} />;
  }
  if (u.progressPercentage != null) {
    const pct = Math.round(Number(u.progressPercentage));
    const status = pct >= 100 ? 'COMPLETED' : pct > 0 ? 'IN_PROGRESS' : 'NOT_STARTED';
    return (
      <div className="stack" style={{ gap: '.25rem', alignItems: 'flex-start' }}>
        <StatusBadge status={status} />
        <span className="small muted">{pct}%{u.stageName ? ` · Overall ${Math.round(u.overallAfter ?? pct)}%` : ''}</span>
      </div>
    );
  }
  if (u.decision?.status) return <StatusBadge status={u.decision.status} />;
  return <span className="badge info">{label(u.updateType)}</span>;
}

function updateRemarkLabel(u) {
  if (u.title) return u.title;
  if (u.materialName) return `Material: ${u.materialName}`;
  if (u.stageName) return u.stageName;
  return label(u.updateType);
}

function CustomerDailyUpdatesTable({ projectId }) {
  const [page, setPage] = useState(1);
  const { data, meta, loading, error, reload } = useFetch(
    () => unwrap(api.get(`/projects/${projectId}/updates?page=${page}&limit=15`)),
    [projectId, page],
  );
  const rows = data ?? [];
  return (
    <Async loading={loading} error={error} onRetry={reload} empty={rows.length === 0} emptyText="No daily updates posted yet">
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="table daily-table" aria-label="Daily site updates">
            <thead>
              <tr>
                <th style={{ width: '18%' }}>Date</th>
                <th style={{ width: '38%' }}>Work Remarks</th>
                <th style={{ width: '20%' }}>Status</th>
                <th style={{ width: '24%' }}>Media</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td data-label="Date" style={{ whiteSpace: 'nowrap' }}>
                    <strong>{fmtDate(u.updateDate)}</strong>
                  </td>
                  <td data-label="Work Remarks">
                    <strong>{updateRemarkLabel(u)}</strong>
                  </td>
                  <td data-label="Status">{updateStatusCell(u)}</td>
                  <td data-label="Media">
                    {u.files?.length ? <AttachmentGallery files={u.files} /> : <span className="small muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination meta={meta} onPage={setPage} />
    </Async>
  );
}

export function CustomerDailyUpdates() {
  const { projects, currentId, setSelected, loading, error, reload } = useCustomerProjects();
  return (
    <div className="stack">
      <div><h1>Daily Updates</h1><p className="muted">Date-wise site work remarks, status, and photos or videos from your project team.</p></div>
      <SiteUpdateSubTabs />
      <Async loading={loading} error={error} onRetry={reload} empty={projects.length === 0} emptyText="No projects are assigned to you yet">
        <ProjectPicker projects={projects} currentId={currentId} onSelect={setSelected} />
        {currentId && <CustomerDailyUpdatesTable key={currentId} projectId={currentId} />}
      </Async>
    </div>
  );
}

export function CustomerDocuments() {
  const { projects, currentId, setSelected, loading, error, reload } = useCustomerProjects();
  return (
    <div className="stack">
      <div><h1>Documents</h1><p className="muted">Access your main quotation, updated quotations, and extra work documents shared by your builder.</p></div>
      <Async loading={loading} error={error} onRetry={reload} empty={projects.length === 0} emptyText="No projects are assigned to you yet">
        <ProjectPicker projects={projects} currentId={currentId} onSelect={setSelected} />
        {currentId && <DocumentsPanel key={currentId} projectId={currentId} role="CUSTOMER" />}
      </Async>
    </div>
  );
}

export const CustomerProjectPage = () => {
  const { id } = useParams();
  return <ProjectView key={id} projectId={id} role="CUSTOMER" />;
};
