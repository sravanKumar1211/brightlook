import api, { unwrap } from '../../services/api.js';
import { useFetch } from '../../hooks/useFetch.js';
import { pct } from '../../utils/format.js';
import { fmtShort } from '../../utils/dates.js';
import { Async, EmptyState, ProgressBar, StatusBadge } from '../../components/common/ui.jsx';
import { DelayImpact, SchedulePill, TimingChip } from './StageBits.jsx';

/** Read-only construction stage progress and timeline status, shown to every role on the project overview. */
export default function StagesProgress({ projectId, refreshKey, showEmpty = false }) {
  const { data, loading, error, reload } = useFetch(() => unwrap(api.get(`/projects/${projectId}/stages`)), [projectId, refreshKey]);
  const stages = data?.stages ?? [];
  if (showEmpty && (loading || error || !stages.length)) {
    return (
      <div className="card">
        <Async loading={loading} error={error} onRetry={reload} empty={!stages.length}>
          <EmptyState title="No stages configured yet">Stages configured by the admin for this project will appear here.</EmptyState>
        </Async>
      </div>
    );
  }
  if (!stages.length) return null;

  const completedCount = stages.filter((s) => s.status === 'COMPLETED').length;
  const overall = Math.round(Number(data?.overallProgress ?? 0));

  return (
    <section className="card stack" aria-label="Construction stages">
      <div className="row between">
        <h2 style={{ margin: 0 }}>Construction stages</h2>
        <span className="small muted">{completedCount} of {stages.length} completed · <strong>{overall}% overall</strong></span>
      </div>
      <SchedulePill schedule={data.schedule} />
      <div className="stage-list">
        {stages.map((s, i) => (
          <article key={s.id} className="stage-card">
            <div className="row between" style={{ gap: '.6rem' }}>
              <div className="row" style={{ gap: '.5rem' }}>
                <span className="stage-num">{i + 1}</span>
                <strong>{s.name}</strong>
              </div>
              <div className="row" style={{ gap: '.4rem' }}>
                <StatusBadge status={s.status} />
                <TimingChip timing={s.timing} />
              </div>
            </div>
            <div style={{ marginTop: '.55rem' }}>
              <div className="row between small" style={{ marginBottom: '.25rem' }}>
                <span className="muted">Completion</span>
                <strong>{pct(s.completionPercent)}</strong>
              </div>
              <ProgressBar value={s.completionPercent} name={`${s.name} progress`} />
            </div>
            <div className="stage-meta small">
              <div><span className="muted">Weight</span><strong>{pct(s.weightPercent)} of project</strong></div>
              <div><span className="muted">Start date</span><strong>{fmtShort(s.plannedStart)}</strong></div>
              <div><span className="muted">Target end</span><strong>{fmtShort(s.plannedEnd)}</strong></div>
              <div><span className="muted">Duration</span><strong>{s.durationDays} {s.durationDays === 1 ? 'day' : 'days'}</strong></div>
            </div>
          </article>
        ))}
      </div>
      {data.delays.length > 0 && (<><h3 style={{ margin: '.4rem 0 0' }}>Delay impact</h3><DelayImpact delays={data.delays} stages={stages} /></>)}
    </section>
  );
}
