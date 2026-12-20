import api, { unwrap } from '../../services/api.js';
import { useFetch } from '../../hooks/useFetch.js';
import { Async, EmptyState } from '../../components/common/ui.jsx';

/** Read-only construction stages and their estimated days, shown to every role on the project overview. */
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

  const totalDays = stages.reduce((sum, s) => sum + (Number(s.durationDays) || 0), 0);

  return (
    <section className="card stack" aria-label="Construction stages">
      <div className="row between">
        <h2 style={{ margin: 0 }}>Construction stages</h2>
        <span className="small muted">
          {stages.length} {stages.length === 1 ? 'stage' : 'stages'} · <strong>{totalDays} estimated {totalDays === 1 ? 'day' : 'days'}</strong>
        </span>
      </div>
      <div className="stage-list">
        {stages.map((s, i) => (
          <article key={s.id} className="stage-card">
            <div className="row between" style={{ gap: '.6rem' }}>
              <div className="row" style={{ gap: '.5rem' }}>
                <span className="stage-num">{i + 1}</span>
                <strong>{s.name}</strong>
              </div>
              <div className="small">
                <span className="muted">Estimated days: </span>
                <strong>{s.durationDays} {Number(s.durationDays) === 1 ? 'day' : 'days'}</strong>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
