import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Topbar from '../../components/layout/Topbar';
import SeverityBadge from '../../components/ui/SeverityBadge';
import StatusBadge from '../../components/ui/StatusBadge';
import Spinner from '../../components/ui/Spinner';
import InvestigationPanel from '../../components/incidents/InvestigationPanel';
import AttachmentsPanel from '../../components/files/AttachmentsPanel';
import { api, errorMessage, getStoredToken, refreshAccessToken } from '../../lib/api';
import { createIncidentRealtimeClient } from '../../lib/realtime-client';
import { canRespond, useAuth } from '../../lib/auth';
import { describeActivity, nextStatuses } from '../../lib/incident-status';
import type { AiInvestigation, Incident, IncidentActivity, IncidentComment, IncidentStatus } from '../../types';

export default function IncidentDetailPage() {
  const { incidentId = '' } = useParams();
  const { user } = useAuth();
  const [incident, setIncident] = useState<Incident | null>(null);
  const [activity, setActivity] = useState<IncidentActivity[]>([]);
  const [comments, setComments] = useState<IncidentComment[]>([]);
  const [tab, setTab] = useState<'activity' | 'comments'>('activity');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusValue, setStatusValue] = useState<IncidentStatus | ''>('');
  const [statusNote, setStatusNote] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [investigation, setInvestigation] = useState<AiInvestigation | null>(null);
  const [aiLoading, setAiLoading] = useState(true);
  const [aiUnavailable, setAiUnavailable] = useState(false);

  const canAct = canRespond(user?.role);
  const allowedNext = incident ? nextStatuses(incident.status) : [];

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [incRes, actRes, commentsRes] = await Promise.all([
        api.get(`/incidents/${incidentId}`),
        api.get(`/incidents/${incidentId}/activity`),
        api.get(`/incidents/${incidentId}/comments`)
      ]);
      setIncident(incRes.data);
      setStatusValue(nextStatuses(incRes.data.status)[0] ?? '');
      const activityList = Array.isArray(actRes.data) ? actRes.data : actRes.data?.items ?? [];
      setActivity(activityList);
      const commentList = Array.isArray(commentsRes.data) ? commentsRes.data : commentsRes.data?.items ?? [];
      setComments(commentList);
      try {
        const aiRes = await api.get(`/ai/investigations/incidents/${incidentId}`);
        setInvestigation(aiRes.data ?? null);
      } catch (aiError) {
        if ((aiError as { response?: { status?: number } }).response?.status === 404) {
          setInvestigation(null);
        } else {
          setAiUnavailable(true);
        }
      } finally {
        setAiLoading(false);
      }
    } catch (e) {
      setError(errorMessage(e, 'Failed to load incident'));
    } finally {
      setLoading(false);
    }
  }, [incidentId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const realtime = createIncidentRealtimeClient({
      getToken: getStoredToken,
      refreshToken: refreshAccessToken,
      onEvent: (event: string, payload: { id?: string; incidentId?: string }) => {
        if (event === 'resync' || payload.id === incidentId || payload.incidentId === incidentId) load();
      },
    });
    return () => realtime.disconnect();
  }, [incidentId, load]);

  const submitStatus = async (e: FormEvent) => {
    e.preventDefault();
    if (!statusValue) return;
    setUpdatingStatus(true);
    setError('');
    try {
      const res = await api.patch(`/incidents/${incidentId}/status`, {
        status: statusValue,
        note: statusNote || undefined
      });
      setIncident((prev) => ({ ...(prev ?? res.data), ...res.data }));
      setStatusValue(nextStatuses(res.data.status)[0] ?? '');
      setStatusNote('');
      const actRes = await api.get(`/incidents/${incidentId}/activity`);
      setActivity(Array.isArray(actRes.data) ? actRes.data : actRes.data?.items ?? []);
    } catch (e) {
      setError(errorMessage(e, 'Could not update status'));
    } finally {
      setUpdatingStatus(false);
    }
  };

  const submitComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setPostingComment(true);
    setError('');
    try {
      const res = await api.post(`/incidents/${incidentId}/comments`, { message: commentText });
      setComments((prev) => [res.data, ...prev]);
      setCommentText('');
    } catch (e) {
      setError(errorMessage(e, 'Could not post comment'));
    } finally {
      setPostingComment(false);
    }
  };

  if (loading) {
    return (
      <>
        <Topbar title="Incident" />
        <div className="page">
          <Spinner />
        </div>
      </>
    );
  }

  if (!incident) {
    return (
      <>
        <Topbar title="Incident not found" />
        <div className="page">
          {error ? <div className="error-banner">{error}</div> : null}
          <Link to="/app/incidents" className="btn btn-secondary">
            Back to incidents
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <Topbar title={incident.title} subtitle={incident.service ? `Service: ${incident.service.name}` : undefined} />
      <div className="page">
        <Link to="/app/incidents" className="btn btn-ghost btn-sm" style={{ marginBottom: 14, paddingLeft: 0 }}>
          <ArrowLeft size={14} /> All incidents
        </Link>

        {error ? <div className="error-banner">{error}</div> : null}

        <div className="incident-detail-grid">
          <div>
            <div className="card card-pad" style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                <SeverityBadge severity={incident.severity} />
                <StatusBadge status={incident.status} />
              </div>
              <p style={{ fontSize: 13.5, lineHeight: 1.6, color: 'var(--text)', margin: 0 }}>
                {incident.description}
              </p>
            </div>

            {aiLoading ? <div className="card card-pad ai-panel ai-muted">Loading investigation...</div> : aiUnavailable ? <div className="card card-pad ai-panel ai-muted">AI analysis is temporarily unavailable. Incident operations continue normally.</div> : <InvestigationPanel incidentId={incidentId} initial={investigation} />}

            <div className="card">
              <div className="tabs" style={{ margin: '0 20px' }}>
                <button className={`tab ${tab === 'activity' ? 'active' : ''}`} onClick={() => setTab('activity')}>
                  Activity
                </button>
                <button className={`tab ${tab === 'comments' ? 'active' : ''}`} onClick={() => setTab('comments')}>
                  Comments
                </button>
              </div>
              <div className="card-pad" style={{ paddingTop: 0 }}>
                {tab === 'activity' ? (
                  activity.length === 0 ? (
                    <p className="metric-hint">No activity recorded yet.</p>
                  ) : (
                    <div className="timeline">
                      {activity.map((a) => {
                        const { label, detail } = describeActivity(a);
                        return (
                          <div className="timeline-item" key={a.id}>
                            <span className="timeline-dot" />
                            <div className="timeline-body">
                              <div className="timeline-action">{label}</div>
                              {detail ? <div className="timeline-detail">{detail}</div> : null}
                              <div className="timeline-time">{new Date(a.createdAt).toLocaleString()}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <>
                    <form onSubmit={submitComment} style={{ marginBottom: 16 }}>
                      <textarea
                        className="input"
                        rows={3}
                        placeholder="Post an update for the team…"
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                        maxLength={2000}
                      />
                      <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} disabled={postingComment}>
                        {postingComment ? 'Posting…' : 'Post comment'}
                      </button>
                    </form>
                    {comments.length === 0 ? (
                      <p className="metric-hint">No comments yet.</p>
                    ) : (
                      comments.map((c) => (
                        <div className="comment" key={c.id}>
                          <div className="comment-meta">
                            <span>{c.authorUserId}</span>
                            <span>{new Date(c.createdAt).toLocaleString()}</span>
                          </div>
                          <div className="comment-text">{c.message}</div>
                        </div>
                      ))
                    )}
                  </>
                )}
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <AttachmentsPanel incidentId={incident.id} />
            </div>
          </div>

          <div className="card card-pad">
            <div className="section-title" style={{ fontSize: 14, marginBottom: 14 }}>
              Details
            </div>
            <dl className="kv-grid" style={{ marginBottom: canAct ? 20 : 0 }}>
              <dt>Started</dt>
              <dd>{new Date(incident.startedAt).toLocaleString()}</dd>
              <dt>Acknowledged</dt>
              <dd>{incident.acknowledgedAt ? new Date(incident.acknowledgedAt).toLocaleString() : '—'}</dd>
              <dt>Resolved</dt>
              <dd>{incident.resolvedAt ? new Date(incident.resolvedAt).toLocaleString() : '—'}</dd>
              <dt>Closed</dt>
              <dd>{incident.closedAt ? new Date(incident.closedAt).toLocaleString() : '—'}</dd>
            </dl>

            {canAct && allowedNext.length === 0 ? (
              <p className="metric-hint" style={{ paddingTop: 16, borderTop: '1px solid var(--hairline)' }}>
                This incident is closed. Closed incidents are read-only.
              </p>
            ) : null}
            {canAct && allowedNext.length > 0 ? (
              <form onSubmit={submitStatus} style={{ paddingTop: 16, borderTop: '1px solid var(--hairline)' }}>
                <label className="field-label" htmlFor="next-status">
                  Move to
                </label>
                <div className="field">
                  <select id="next-status" className="select" value={statusValue} onChange={(e) => setStatusValue(e.target.value as IncidentStatus)}>
                    {allowedNext.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <textarea
                    className="input"
                    rows={2}
                    aria-label="Status note"
                    placeholder="Optional note"
                    value={statusNote}
                    onChange={(e) => setStatusNote(e.target.value)}
                    maxLength={1000}
                  />
                </div>
                <button className="btn btn-primary" style={{ width: '100%' }} disabled={updatingStatus}>
                  {updatingStatus ? 'Updating…' : 'Update status'}
                </button>
              </form>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
