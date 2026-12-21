import { useState } from 'react';
import api, { errorMessage, unwrap } from '../../services/api.js';
import { useFetch } from '../../hooks/useFetch.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Async, EmptyState } from '../../components/common/ui.jsx';

/** Read-only for PM/Customer; Admin can toggle stage completion. */
export default function StagesProgress({ projectId, refreshKey, showEmpty = false, role, onChanged }) {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => unwrap(api.get(`/projects/${projectId}/stages`)), [projectId, refreshKey]);
  const [busyId, setBusyId] = useState(null);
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
  const currentIdx = stages.findIndex((s) => s.status !== 'COMPLETED');
  const isAdmin = role === 'ADMIN';

  const toggleComplete = async (stage) => {
    const nextCompleted = stage.status !== 'COMPLETED';
    setBusyId(stage.id);
    try {
      await api.post(`/projects/${projectId}/stages/${stage.id}/complete`, { completed: nextCompleted });
      toast.success(nextCompleted ? `${stage.name} marked complete` : `${stage.name} re-opened`);
      reload();
      onChanged?.();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="card stack" aria-label="Construction stages">
      <div className="row between">
        <h2 style={{ margin: 0 }}>Construction stages</h2>
        <span className="small muted">
          {stages.length} {stages.length === 1 ? 'stage' : 'stages'} · <strong>{totalDays} estimated {totalDays === 1 ? 'day' : 'days'}</strong>
        </span>
      </div>
      <div className="stage-list">
        {stages.map((s, i) => {
          const isCompleted = s.status === 'COMPLETED';
          const isCurrent = !isCompleted && i === currentIdx;
          const phaseLabel = isCompleted ? 'Completed' : isCurrent ? 'Current' : 'Upcoming';
          const phaseClass = isCompleted ? 'badge ok' : isCurrent ? 'badge info' : 'badge';

          return (
            <article
              key={s.id}
              className="stage-card"
              style={{
                borderColor: isCurrent ? 'var(--accent)' : undefined,
                background: isCompleted ? 'rgba(22, 163, 74, 0.04)' : isCurrent ? 'rgba(15, 118, 110, 0.04)' : undefined,
              }}
            >
              <div className="row between" style={{ gap: '.6rem', flexWrap: 'wrap' }}>
                <div className="row" style={{ gap: '.5rem' }}>
                  <span className="stage-num">{isCompleted ? '✓' : i + 1}</span>
                  <strong style={{ textDecoration: isCompleted ? 'line-through' : 'none', opacity: isCompleted ? 0.72 : 1 }}>
                    {s.name}
                  </strong>
                  <span className={phaseClass}>{phaseLabel}</span>
                </div>
                <div className="row" style={{ gap: '.6rem' }}>
                  <div className="small">
                    <span className="muted">Estimated days: </span>
                    <strong>{s.durationDays} {Number(s.durationDays) === 1 ? 'day' : 'days'}</strong>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      className={`btn sm ${isCompleted ? 'ghost' : 'action'}`}
                      disabled={busyId === s.id}
                      onClick={() => toggleComplete(s)}
                    >
                      {busyId === s.id ? 'Saving…' : isCompleted ? 'Re-open' : 'Mark complete'}
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
