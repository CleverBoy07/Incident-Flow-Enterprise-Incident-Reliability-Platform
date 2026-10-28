import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiInvestigation } from '../../types';
import { investigationsApi } from '../../lib/api';

const ACTIVE = new Set<AiInvestigation['status']>(['QUEUED', 'RUNNING']);
const knowledge = (sourceType: string) => sourceType === 'HISTORICAL_KNOWLEDGE';

export default function InvestigationPanel({ incidentId, initial }: { incidentId: string; initial: AiInvestigation | null }) {
  const [investigation, setInvestigation] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState('');
  const attempts = useRef(0);
  const requestInFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const safeMessage = (error: unknown, fallback: string) => {
    const status = (error as { response?: { status?: number } }).response?.status;
    if (status === 401 || status === 403) return 'You do not have access to this investigation.';
    if (status === 404) return 'No investigation has been recorded yet.';
    if (status === 409) return 'An investigation is already in progress. Refresh to view its status.';
    if (status === 422) return 'This investigation request could not be processed.';
    if (status === 429) return 'Too many requests. Please wait a moment and try again.';
    if (status && status >= 500) return 'The investigation service is temporarily unavailable.';
    return fallback;
  };

  const refresh = useCallback(async (quiet = false) => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    if (!quiet && mounted.current) setLoading(true);
    if (mounted.current) setMessage('');
    try {
      const result = await investigationsApi.getForIncident(incidentId);
      if (mounted.current) setInvestigation(result);
    }
    catch (error) {
      if (mounted.current) setMessage(safeMessage(error, 'Unable to refresh investigation. Check your connection and try again.'));
    } finally {
      requestInFlight.current = false;
      if (!quiet && mounted.current) setLoading(false);
    }
  }, [incidentId]);

  useEffect(() => { setInvestigation(initial); }, [initial]);
  useEffect(() => {
    if (!investigation || !ACTIVE.has(investigation.status)) return;
    attempts.current = 0;
    const timer = window.setInterval(() => {
      if (attempts.current++ >= 24) { window.clearInterval(timer); setMessage('Investigation is still running. Refresh to check again.'); return; }
      void refresh(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [investigation?.status, refresh]);

  const start = async () => {
    if (starting || requestInFlight.current) return;
    setStarting(true); setMessage('');
    try { await investigationsApi.startForIncident(incidentId); await refresh(true); }
    catch (error) { if (mounted.current) setMessage(safeMessage(error, 'Unable to start investigation. Check your connection and try again.')); }
    finally { if (mounted.current) setStarting(false); }
  };
  const status = investigation?.status;
  const liveEvidence = investigation?.evidence.filter((item) => !knowledge(item.sourceType)) ?? [];
  const knowledgeEvidence = investigation?.evidence.filter((item) => knowledge(item.sourceType)) ?? [];

  return <section className="card card-pad ai-panel" aria-labelledby="ai-investigation-title">
    <div className="ai-panel-heading"><div><div className="section-title" id="ai-investigation-title" style={{ fontSize: 14 }}>AI investigation</div><div className="section-sub">Read-only, evidence-backed analysis. Historical knowledge is context, not proof.</div></div>{status ? <span className={`ai-status ai-status-${status.toLowerCase()}`}>{status.replaceAll('_', ' ')}</span> : null}</div>
    <div className="ai-actions"><button className="btn btn-secondary btn-sm" onClick={() => void refresh()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>{!investigation || !ACTIVE.has(investigation.status) ? <button className="btn btn-primary btn-sm" onClick={() => void start()} disabled={starting}>{starting ? 'Starting…' : investigation ? 'Reinvestigate' : 'Start investigation'}</button> : null}</div>
    {message ? <div className="ai-message" role="status">{message}</div> : null}
    {!investigation ? <div className="ai-muted">No investigation has been recorded for this incident yet.</div> : <>
      {status === 'INSUFFICIENT_EVIDENCE' ? <div className="info-banner">The investigation completed without enough evidence to determine a root cause.</div> : null}
      {status === 'FAILED' ? <div className="error-banner">The investigation could not complete. Refresh or start a new investigation.</div> : null}
      {status === 'CANCELLED' ? <div className="ai-muted">This investigation was cancelled.</div> : null}
      {investigation.rootCause ? <div className="ai-root-cause"><div className="metric-label">Root cause</div><div className="ai-root-cause-value">{investigation.rootCause}</div>{typeof investigation.confidence === 'number' ? <div className="ai-confidence">Backend confidence {Math.round(investigation.confidence * 100)}%</div> : null}</div> : null}
      {investigation.summary ? <p className="ai-summary">{investigation.summary}</p> : null}
      <Evidence title="Live operational evidence" items={liveEvidence} />
      <Evidence title="Historical / operational knowledge" items={knowledgeEvidence} knowledge />
      {investigation.hypotheses.length > 0 ? <div className="ai-section"><div className="metric-label">Hypotheses</div>{investigation.hypotheses.map((item) => <div className="ai-list-item" key={item.id}><span className="ai-rank">{item.rank}</span><div><strong>{item.statement}</strong><div className="ai-meta">{item.status}{typeof item.confidence === 'number' ? ` · ${Math.round(item.confidence * 100)}% confidence` : ''}</div>{item.description ? <div className="ai-detail">{item.description}</div> : null}<EvidenceLinks label="Supporting evidence" items={item.supportingEvidence} /><EvidenceLinks label="Contradicting evidence" items={item.contradictingEvidence} /></div></div>)}</div> : null}
      {investigation.recommendations.length > 0 ? <div className="ai-section"><div className="metric-label">Recommendations</div>{investigation.recommendations.map((item) => <div className="ai-recommendation" key={item.id}><div className="ai-recommendation-title">{item.action}</div><div className="ai-recommendation-copy">{item.rationale}</div><div className="ai-recommendation-meta">Risk: {item.riskLevel} · Informational only · Approval required</div></div>)}</div> : null}
      {investigation.toolCalls.length > 0 ? <div className="ai-section"><div className="metric-label">Tool activity</div>{investigation.toolCalls.map((item) => <div className="ai-tool-call" key={item.id}><span className="ai-tool-icon">{item.status === 'SUCCESS' || item.status === 'COMPLETED' ? '✓' : '!'}</span><span><strong>{item.toolName}</strong><span className="ai-meta"> · {new Date(item.completedAt ?? item.startedAt).toLocaleString()}{typeof item.durationMs === 'number' ? ` · ${item.durationMs}ms` : ''}</span></span><span className="ai-tool-status">{item.status}</span></div>)}</div> : null}
    </>}
  </section>;
}

function Evidence({ title, items, knowledge = false }: { title: string; items: AiInvestigation['evidence']; knowledge?: boolean }) {
  if (!items.length) return null;
  return <div className="ai-section"><div className="metric-label">{title}</div>{knowledge ? <div className="ai-muted">These sources can inform hypotheses but do not establish current incident state.</div> : null}{items.map((item) => <div className="ai-list-item" key={item.id}><span className="ai-bullet" /><div><strong>{item.sourceType.replaceAll('_', ' ')}</strong><details className="ai-evidence-detail"><summary>View safe evidence summary</summary><div>{item.summary}</div></details><EvidenceTimestamp metadata={item.metadata} /></div></div>)}</div>;
}

function EvidenceTimestamp({ metadata }: { metadata?: Record<string, unknown> | null }) {
  const observedAt = metadata?.observedAt;
  if (typeof observedAt !== 'string' || Number.isNaN(Date.parse(observedAt))) return null;
  return <div className="ai-meta">Observed {new Date(observedAt).toLocaleString()}</div>;
}

function EvidenceLinks({ label, items }: { label: string; items?: string[] | null }) {
  if (!items?.length) return null;
  return <details className="ai-evidence-links"><summary>{label} ({items.length})</summary><ul>{items.map((item, index) => <li key={`${label}-${index}`}>{item}</li>)}</ul></details>;
}
