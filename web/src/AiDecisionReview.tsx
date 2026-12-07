import { useEffect, useState } from 'react';
import { PanelDialog } from './PanelDialog';
import { getAiDecisions, saveAiFeedback } from './firebase';
import { STEPS, type AiDecision, type Attempt, type DecisionBatch, type ReviewInput, type SavedReview } from './aiMonitorData';

const MAX_CORRECTION = 1000;
const message = (error: unknown, fallback: string) =>
  (error as { code?: string } | null)?.code === 'functions/not-found' ? 'This attempt is no longer available.' : fallback;

export function AiDecisionReview({ attempt, close }: { attempt: Attempt; close: () => void }) {
  const [batch, setBatch] = useState<DecisionBatch>();
  const [error, setError] = useState('');
  const [load, setLoad] = useState(0);
  const [busy, setBusy] = useState(false);
  const key = { step: attempt.step, attemptId: attempt.id };

  useEffect(() => {
    let active = true;
    setError('');
    getAiDecisions({ step: attempt.step, attemptId: attempt.id }).then((data) => {
      if (active) setBatch(data);
    }).catch((err) => {
      if (active) setError(message(err, 'Could not load these choices. Try again.'));
    });
    return () => { active = false; };
  }, [attempt.step, attempt.id, load]);

  async function save(index: number, review: ReviewInput) {
    setBusy(true);
    try {
      const saved = await saveAiFeedback(key, index, review);
      setBatch((prior) => prior && ({ ...prior, reviews: { ...prior.reviews, [index]: saved } }));
    } finally {
      setBusy(false);
    }
  }

  return <PanelDialog titleId="ai-review-title" className="ai-review-dialog" close={() => { if (!busy) close(); }}>
    <div className="ai-review-content">
      <header className="ai-review-header">
        <div><p className="eyebrow">REVIEW AI CHOICES</p><h2 id="ai-review-title">{STEPS[attempt.step].label}</h2></div>
        <button type="button" className="secondary-button" aria-label="Close decision review" disabled={busy} onClick={close}>Close</button>
      </header>
      <p className="ai-note">{attempt.source} · {attempt.runId}{attempt.attempt > 1 ? ` · Attempt ${attempt.attempt}` : ''}</p>
      <p>Was each choice right? Feedback is saved for review. It doesn’t change the event feed or automatically retrain the AI.</p>
      {error ? <div className="ai-notice" role="alert">{error} <button type="button" className="text-button" onClick={() => setLoad((value) => value + 1)}>Retry</button></div>
        : !batch ? <p className="ai-note" role="status">Loading choices…</p>
          : !batch.decisions.length ? <p className="ai-notice">No choices were recorded for this attempt.</p>
            : <>
              <p className="ai-note" role="status">{Object.keys(batch.reviews).length} of {batch.decisions.length} {batch.decisions.length === 1 ? 'choice' : 'choices'} reviewed{batch.decisionCount > batch.decisions.length ? ` · Showing the first ${batch.decisions.length} of ${batch.decisionCount} choices` : ''}.</p>
              <div className="ai-review-choices">{batch.decisions.map((decision, index) => <ChoiceCard key={index} index={index}
                decision={decision} saved={batch.reviews[index]} step={attempt.step} busy={busy} save={(review) => save(index, review)} />)}</div>
            </>}
    </div>
  </PanelDialog>;
}

function ChoiceCard({ decision, index, saved, step, busy, save }: {
  decision: AiDecision; index: number; saved?: SavedReview; step: Attempt['step']; busy: boolean;
  save: (review: ReviewInput) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [correction, setCorrection] = useState('');
  const [error, setError] = useState('');
  async function submit(review: ReviewInput) {
    setError('');
    try {
      await save(review);
      setEditing(false);
    } catch (err) {
      setError(message(err, 'Could not save your feedback. Try again.'));
    }
  }
  const alternatives = decision.alternatives ?? [];
  const correctionId = `ai-correction-${index}`;
  return <article className="ai-choice">
    <h3>{decision.subject}</h3>
    <p className="ai-choice-value"><strong>AI chose:</strong> {decision.choice}</p>
    {!!decision.facts.length && <dl className="ai-choice-facts">{decision.facts.map((fact) => <div key={fact.label}>
      <dt>{fact.label}</dt><dd>{fact.value || '—'}</dd>
    </div>)}</dl>}
    {alternatives.length > 0 && <details open={step === 'venue_lookup' ? true : undefined}>
      <summary>{step === 'venue_lookup' ? 'Suggested locations' : 'Candidates considered'} ({decision.alternativeCount ?? alternatives.length})</summary>
      <ul>{alternatives.map((value, i) => <li key={i}>{value}</li>)}</ul>
      {(decision.alternativeCount ?? alternatives.length) > alternatives.length && <p className="ai-note">Showing the first {alternatives.length}.</p>}
    </details>}
    {decision.sourceUrl && <a href={decision.sourceUrl} target="_blank" rel="noopener noreferrer">Open source listing ↗</a>}
    <div className="ai-verdict" role="group" aria-label={`Was the AI right about ${decision.subject}?`}>
      <span>Was this right?</span>
      <button type="button" className="secondary-button" aria-pressed={saved?.verdict === 'yes' && !editing} disabled={busy} onClick={() => { void submit({ verdict: 'yes' }); }}>Yes</button>
      <button type="button" className="secondary-button" aria-pressed={editing || saved?.verdict === 'no'} disabled={busy} onClick={() => {
        setCorrection(saved?.verdict === 'no' ? saved.correction : '');
        setError('');
        setEditing(true);
      }}>{saved?.verdict === 'no' ? 'No · Edit correction' : 'No'}</button>
    </div>
    {editing ? <form className="ai-correction" onSubmit={(event) => {
      event.preventDefault();
      if (correction.trim() && !busy) void submit({ verdict: 'no', correction: correction.trim() });
    }}>
      <label htmlFor={correctionId}>What should the AI have said instead?</label>
      <textarea id={correctionId} value={correction} onChange={(event) => setCorrection(event.target.value)} maxLength={MAX_CORRECTION} required rows={3} />
      <div><button type="submit" className="secondary-button" disabled={busy || !correction.trim()}>Save correction</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => { setEditing(false); setError(''); }}>Cancel</button></div>
    </form> : saved && <p className="ai-saved-verdict" role="status">{saved.verdict === 'yes' ? 'Saved: Yes' : <>Saved correction: <span>{saved.correction}</span></>}</p>}
    {error && <p className="ai-review-error" role="alert">{error}</p>}
  </article>;
}
