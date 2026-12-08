import { useEffect, useState } from 'react';
import { AiDecisionReview } from './AiDecisionReview';
import { ADMIN_EMAIL } from './categories';
import { getAiMonitor, onAuthChange, signInWithGoogle, signOut, type User } from './firebase';
import { DECISION_RESULTS, filterAttempts, ISSUES, STEPS, summarize, type Attempt, type DecisionResultFilter, type MonitorSnapshot, type OutcomeFilter, type Step, type WindowHours } from './aiMonitorData';
import './aiMonitor.css';

const NUMBER = new Intl.NumberFormat('en-US');
const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'America/New_York' });
const PAGE_SIZE = 25;
const outcomes = { ok: 'Succeeded', partial: 'Partial', error: 'Failed' };
const duration = (ms: number) => ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

export function AiMonitor() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  useEffect(() => onAuthChange(setUser), []);
  const canView = user?.email === ADMIN_EMAIL && user.emailVerified;
  async function changeAuth() {
    setAuthBusy(true);
    setAuthError('');
    try {
      if (user) await signOut();
      else await signInWithGoogle();
    } catch {
      setAuthError(user ? 'Could not sign out. Try again.' : 'Could not sign in. Allow Google sign-in pop-ups and try again.');
    } finally {
      setAuthBusy(false);
    }
  }

  return <div className="pulse-app ai-monitor">
    <header className="site-header"><div className="ai-header-inner">
      <a className="wordmark" href="/"><span className="pulse-dot" aria-hidden="true" />Pulse</a>
      <div className="ai-header-actions"><a href="/">Back to events</a>
        {user && <button type="button" className="account-button" disabled={authBusy} onClick={changeAuth}>Sign out</button>}
      </div>
    </div></header>
    <main className="browse-main ai-main">
      <p className="eyebrow">PULSE ADMIN</p>
      <h1>AI monitoring</h1>
      <p className="ai-intro">See how the AI steps that power Pulse’s event feed are performing.</p>
      {authError && <p className="ai-notice" role="alert">{authError}</p>}
      {user === undefined ? <p className="ai-notice" role="status">Checking your sign-in…</p>
        : !canView ? <section className="ai-notice">
          <h2>{user ? 'Administrator access required' : 'Sign in to view monitoring'}</h2>
          <p>{user ? 'Sign out and use the verified Pulse admin account.' : 'Use your Pulse admin Google account to see AI activity.'}</p>
          {!user && <button type="button" className="secondary-button" disabled={authBusy} onClick={changeAuth}>{authBusy ? 'Signing in…' : 'Sign in with Google'}</button>}
        </section>
          : <MonitorData key={user.uid} />}
    </main>
  </div>;
}

function MonitorData() {
  const [hours, setHours] = useState<WindowHours>(24);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState<MonitorSnapshot>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [step, setStep] = useState<Step | 'all'>('all');
  const [source, setSource] = useState('');
  const [outcome, setOutcome] = useState<OutcomeFilter>('all');
  const [result, setResult] = useState<DecisionResultFilter>('all');
  const [runId, setRunId] = useState('');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [reviewing, setReviewing] = useState<Attempt>();
  const [withChoices, setWithChoices] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getAiMonitor(hours).then((data) => {
      if (active) setSnapshot(data);
    }).catch((err: { code?: string }) => {
      if (!active) return;
      if (err.code === 'functions/permission-denied' || err.code === 'functions/unauthenticated') {
        setSnapshot(undefined);
        setError('Monitoring requires the verified Pulse admin account. Sign in again to retry.');
      } else {
        setError('Could not load monitoring data. Try refreshing.');
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [hours, refresh]);

  const attempts = snapshot?.steps.flatMap((group) => group.attempts) ?? [];
  const sources = [...new Set(attempts.map((row) => row.source))].sort();
  const filtered = filterAttempts(withChoices ? attempts.filter((entry) => entry.decisionCount) : attempts, { step, source, outcome, runId, result });
  function selectStep(value: Step | 'all') {
    setStep(value);
    if (value !== 'all' && result !== 'all' && DECISION_RESULTS[result].step !== value) setResult('all');
    setVisible(PAGE_SIZE);
  }
  function selectWindow(value: WindowHours) {
    setSnapshot(undefined);
    setLoading(true);
    setError('');
    setHours(value);
    setSource('');
    setVisible(PAGE_SIZE);
  }

  return <>
    <div className="ai-toolbar">
      <label className="field">Time range<select value={hours} onChange={(event) => selectWindow(Number(event.target.value) as WindowHours)}>
        <option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option>
      </select></label>
      <button className="secondary-button" type="button" disabled={loading} onClick={() => { setLoading(true); setRefresh((value) => value + 1); }}>
        {loading ? 'Refreshing…' : 'Refresh'}
      </button>
      <p className="ai-as-of" role="status">{loading ? 'Loading monitoring data…' : snapshot ? `Last checked ${DATE.format(snapshot.asOfMs)} ET` : ''}</p>
    </div>
    {error && <p className="ai-notice" role="alert">{error}{snapshot ? ' Showing the last successful refresh.' : ''}</p>}
    {snapshot && <>
      <section className="ai-steps" aria-label="AI step summaries">
        {snapshot.steps.map((group) => <StepCard key={group.step} group={group} selected={step === group.step}
          limit={snapshot.limitPerStep} select={() => selectStep(step === group.step ? 'all' : group.step)} />)}
      </section>
      <p className="ai-note">Summaries cover completed, recorded model attempts in this window. Cache hits and rule-based decisions do not call the model. Provider SDK retries may be included inside one attempt.</p>
      <section className="ai-history" aria-labelledby="ai-history-title">
        <h2 id="ai-history-title">Recent attempts</h2>
        <div className="ai-toolbar ai-filters">
          <label className="field">Step<select value={step} onChange={(event) => selectStep(event.target.value as Step | 'all')}>
            <option value="all">All steps</option>
            {Object.entries(STEPS).map(([key, value]) => <option value={key} key={key}>{value.label}</option>)}
          </select></label>
          {step !== 'extraction' && <label className="field">Decision result<select value={result} onChange={(event) => { setResult(event.target.value as DecisionResultFilter); setVisible(PAGE_SIZE); }}>
            <option value="all">All decision results</option>
            {Object.entries(DECISION_RESULTS).filter(([, value]) => step === 'all' || value.step === step)
              .map(([key, value]) => <option value={key} key={key}>{value.label}</option>)}
          </select></label>}
          <label className="field">Outcome<select value={outcome} onChange={(event) => { setOutcome(event.target.value as OutcomeFilter); setVisible(PAGE_SIZE); }}>
            <option value="all">All outcomes</option>
            {Object.entries(outcomes).map(([key, value]) => <option value={key} key={key}>{value}</option>)}
          </select></label>
          <label className="field">Source<select value={source} onChange={(event) => { setSource(event.target.value); setVisible(PAGE_SIZE); }}>
            <option value="">All sources</option>
            {source && !sources.includes(source) && <option value={source}>{source}</option>}
            {sources.map((value) => <option value={value} key={value}>{value}</option>)}
          </select></label>
          <label className="field ai-run-filter">Run or replay ID<input type="search" placeholder="Search IDs" value={runId} maxLength={128} onChange={(event) => { setRunId(event.target.value); setVisible(PAGE_SIZE); }} /></label>
          <label className="ai-review-filter"><input type="checkbox" checked={withChoices} onChange={(event) => { setWithChoices(event.target.checked); setVisible(PAGE_SIZE); }} /> Reviewable choices only</label>
        </div>
        {snapshot.steps.some((group) => group.truncated) && <p className="ai-note">Filters apply to the loaded attempts, up to the latest {snapshot.limitPerStep} per step.</p>}
        {!attempts.length ? <p className="ai-empty">No AI attempts have been recorded in this window. Activity appears here after Pulse makes a model call.</p>
          : !filtered.length ? <p className="ai-empty">No recorded attempts match these filters.</p>
            : <>
              <div className="ai-table-wrap" role="region" aria-label="AI attempt history" tabIndex={0}>
                <table className="ai-table">
                  <thead><tr><th scope="col">Time (ET)</th><th scope="col">Step</th><th scope="col">Outcome</th><th scope="col">Source / run</th><th scope="col">Feedback</th><th scope="col">Latency</th><th scope="col">Tokens in / out</th></tr></thead>
                  <tbody>{filtered.slice(0, visible).map((entry) => <AttemptRow entry={entry} key={entry.id} review={() => setReviewing(entry)} />)}</tbody>
                </table>
              </div>
              <div className="ai-pagination">
                <p role="status">Showing {Math.min(visible, filtered.length)} of {filtered.length} matching attempts</p>
                {visible < filtered.length && <button className="secondary-button" type="button" onClick={() => setVisible((value) => value + PAGE_SIZE)}>Show more</button>}
              </div>
            </>}
      </section>
    </>}
    {reviewing && <AiDecisionReview key={reviewing.id} attempt={reviewing} close={() => setReviewing(undefined)} />}
  </>;
}

function StepCard({ group, selected, limit, select }: { group: MonitorSnapshot['steps'][number]; selected: boolean; limit: number; select: () => void }) {
  const info = STEPS[group.step];
  const stats = summarize(group.attempts);
  return <article className="ai-step">
    <h2><button type="button" aria-pressed={selected} onClick={select}>{info.label}</button></h2>
    <p>{info.description}</p>
    {stats.count ? <>
      <div className="ai-result-bar" aria-hidden="true">
        <span className="ok" style={{ flexGrow: stats.count - stats.errors - stats.partial }} />
        <span className="partial" style={{ flexGrow: stats.partial }} />
        <span className="error" style={{ flexGrow: stats.errors }} />
      </div>
      <dl className="ai-metrics">
        <div><dt>Attempts</dt><dd>{NUMBER.format(stats.count)}</dd></div>
        <div><dt>Failed</dt><dd>{stats.errors}</dd></div>
        <div><dt>Partial</dt><dd>{stats.partial}</dd></div>
        <div><dt>p95 latency</dt><dd>{stats.p95 === undefined ? '—' : duration(stats.p95)}</dd></div>
        <div><dt>Tokens reported</dt><dd title={`Usage available for ${stats.tokenRows} of ${stats.count} attempts`}>{stats.tokenRows ? NUMBER.format(stats.tokens) : '—'}</dd></div>
      </dl>
    </> : <p className="ai-no-attempts">No recorded attempts</p>}
    {group.truncated && <p className="ai-note">Latest {limit} only; older attempts are omitted.</p>}
  </article>;
}

function AttemptRow({ entry, review }: { entry: Attempt; review: () => void }) {
  const output = entry.resultCount === undefined ? null
    : entry.step === 'extraction' ? `${entry.resultCount} valid · ${entry.rejectedCount ?? 0} rejected`
      : entry.step === 'venue_lookup' ? entry.resultCount === 0 ? 'No location found' : `${entry.resultCount} ${entry.resultCount === 1 ? 'location' : 'locations'} found`
        : entry.resultCount ? 'Duplicate found' : 'No match';
  return <tr>
    <td><time dateTime={new Date(entry.completedAtMs).toISOString()}>{DATE.format(entry.completedAtMs)}</time></td>
    <td>{STEPS[entry.step].label}<small>{entry.model}</small></td>
    <td><span className={`ai-status ${entry.status}`}>{outcomes[entry.status]}</span>
      {entry.issue && <small>{ISSUES[entry.issue] ?? 'Unknown issue'}</small>}
      {output && <small>{output}</small>}
    </td>
    <td>{entry.source}<small>{entry.runId}</small>
      {entry.replayId && <small>Replay: {entry.replayId}</small>}
      {(entry.attempt > 1 || (entry.queueAttempt ?? 0) > 1) && <small>{entry.attempt > 1 ? `Model attempt ${entry.attempt}` : `Queue attempt ${entry.queueAttempt}`}</small>}
    </td>
    <td className="ai-review-action">{entry.decisionCount ? <button className="text-button" type="button" onClick={review} aria-label={`Review choices for ${STEPS[entry.step].label}, ${entry.source}, ${DATE.format(entry.completedAtMs)} ET`}>Review choices</button> : '—'}</td>
    <td>{duration(entry.durationMs)}</td>
    <td>{entry.inputTokens === undefined ? '—' : NUMBER.format(entry.inputTokens)} / {entry.outputTokens === undefined ? '—' : NUMBER.format(entry.outputTokens)}</td>
  </tr>;
}
