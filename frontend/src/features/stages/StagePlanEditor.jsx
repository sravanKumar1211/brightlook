import { diffDays, latestEnd, scheduleStages, todayIso } from '../../utils/dates.js';

let counter = 0;
export const withKeys = (items) => items.map((s) => ({ key: s.id ?? `new-${(counter += 1)}`, ...s }));
export const blankStage = () => ({ key: `new-${(counter += 1)}`, name: '', weightPercent: '', durationDays: '', startOffsetDays: 0, parallel: false });

/** Rows loaded from the server: a stage that starts the same day as the one before it is shown as "together". */
export const fromServer = (stages) => withKeys(stages.map((s, i) => ({
  ...s, parallel: i > 0 && Number(s.startOffsetDays) === -Number(stages[i - 1].durationDays),
})));

/** Days between this stage and the end of the previous one: "together" = start the same day as the previous stage. */
export const effectiveOffset = (plan, i) => {
  if (i === 0) return 0;
  return plan[i].parallel ? -(Number(plan[i - 1].durationDays) || 0) : Number(plan[i].startOffsetDays) || 0;
};
export const planForSchedule = (plan) => plan.map((s, i) => ({ ...s, startOffsetDays: effectiveOffset(plan, i) }));

/** Evenly split 100% across stages (rounded to 2 decimals, summing exactly to 100%). */
export function equalWeights(count) {
  if (count <= 0) return [];
  const base = Math.floor(10000 / count) / 100;
  const remainder = Math.round((100 - base * count) * 100) / 100;
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? Math.round((base + remainder) * 100) / 100 : base));
}

const hasValidWeight = (s) => {
  if (s.weightPercent === '' || s.weightPercent === null || s.weightPercent === undefined) return false;
  const w = Number(s.weightPercent);
  return Number.isFinite(w) && w >= 1 && w <= 100;
};

/** Strip UI-only fields before sending to the API, auto-distributing 100% if weights are not set. */
export const toPayload = (plan) => {
  const sum = Math.round(plan.reduce((a, s) => a + (Number(s.weightPercent) || 0), 0) * 100) / 100;
  const keepWeights = plan.length > 0 && plan.every(hasValidWeight) && sum >= 1 && sum <= 100;
  const weights = keepWeights ? null : equalWeights(plan.length);
  return planForSchedule(plan).map((s, i) => ({
    ...(s.id ? { id: s.id } : {}),
    name: s.name.trim(),
    weightPercent: keepWeights ? Number(s.weightPercent) : weights[i],
    durationDays: Number(s.durationDays),
    startOffsetDays: s.startOffsetDays,
  }));
};

export function validatePlan(plan, startDate) {
  if (!plan.length) return '';
  if (plan.some((s) => s.name.trim().length < 2)) return 'Every stage needs a name';
  if (plan.some((s) => !(Number(s.durationDays) >= 1))) return 'Every stage needs expected days of at least 1';
  const refStart = startDate || todayIso();
  const early = scheduleStages(refStart, planForSchedule(plan)).find((s) => s.plannedStart < refStart);
  return early ? `"${early.name}" would start before the project start date` : '';
}

/**
 * Plan the construction stages with their name and expected days.
 */
export default function StagePlanEditor({ plan, onChange, startDate, error }) {
  const set = (key, patch) => onChange(plan.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (i, d) => {
    const next = [...plan]; const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const allHaveDays = plan.length > 0 && plan.every((s) => Number(s.durationDays) >= 1);
  const totalDays = allHaveDays
    ? (() => {
        const refStart = startDate || todayIso();
        const scheduled = scheduleStages(refStart, planForSchedule(plan));
        return diffDays(scheduled[0].plannedStart, latestEnd(scheduled)) + 1;
      })()
    : plan.reduce((sum, s) => sum + (Number(s.durationDays) >= 1 ? Number(s.durationDays) : 0), 0);

  return (
    <fieldset className="card flat" style={{ margin: '0 0 1rem', padding: '1rem' }}>
      <legend className="small" style={{ fontWeight: 700, padding: '0 .4rem' }}>Construction stages</legend>

      {plan.length === 0 && <p className="small muted" style={{ marginTop: 0 }}>No stages yet. Add the stages of this project, e.g. Foundation, Structure, Finishing.</p>}
      {plan.length > 0 && (
        <div className="table-wrap">
          <table className="table" aria-label="Construction stages">
            <thead><tr><th style={{ width: 24 }}>#</th><th>Stage</th><th style={{ width: 130 }}>Expected days</th><th style={{ width: 120 }} /></tr></thead>
            <tbody>
              {plan.map((s, i) => (
                <tr key={s.key}>
                  <td>{i + 1}</td>
                  <td>
                    <input autoComplete="off" aria-label={`Stage ${i + 1} name`} value={s.name} onChange={(e) => set(s.key, { name: e.target.value })} placeholder="e.g. Foundation" />
                    {i > 0 && (
                      <label className="row small" style={{ fontWeight: 400, margin: '.3rem 0 0', gap: '.4rem' }}>
                        <input autoComplete="off" type="checkbox" style={{ width: 'auto' }} checked={!!s.parallel} onChange={(e) => set(s.key, { parallel: e.target.checked, startOffsetDays: 0 })} />
                        Runs together with the previous stage
                      </label>
                    )}
                  </td>
                  <td><input autoComplete="off" aria-label={`Stage ${i + 1} expected days`} type="number" min="1" step="1" value={s.durationDays} onChange={(e) => set(s.key, { durationDays: e.target.value })} placeholder="e.g. 30" /></td>
                  <td><div className="row" style={{ flexWrap: 'nowrap', gap: '.2rem', justifyContent: 'flex-end' }}>
                    <button type="button" className="btn sm ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                    <button type="button" className="btn sm ghost" aria-label="Move down" disabled={i === plan.length - 1} onClick={() => move(i, 1)}>↓</button>
                    <button type="button" className="btn sm ghost" aria-label={`Remove stage ${i + 1}`} onClick={() => onChange(plan.filter((x) => x.key !== s.key))}>✕</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td /><td><strong>Total</strong></td>
                <td><strong>{totalDays} {totalDays === 1 ? 'day' : 'days'}</strong></td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {error && <div className="error-text" role="alert">{error}</div>}
      <div className="row" style={{ marginTop: '.6rem' }}>
        <button type="button" className="btn sm ghost" onClick={() => onChange([...plan, blankStage()])}>+ Add stage</button>
      </div>
    </fieldset>
  );
}
