/**
 * Mirrors the server's STATUS_TRANSITIONS (incident-service). The server is
 * authoritative; this only keeps the UI from offering moves it will reject.
 */
export const STATUS_TRANSITIONS = {
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'],
  ACKNOWLEDGED: ['INVESTIGATING', 'MITIGATED', 'RESOLVED'],
  INVESTIGATING: ['MITIGATED', 'RESOLVED'],
  MITIGATED: ['INVESTIGATING', 'RESOLVED'],
  RESOLVED: ['INVESTIGATING', 'CLOSED'],
  CLOSED: [],
};

export function nextStatuses(status) {
  return STATUS_TRANSITIONS[status] ?? [];
}

const ACTION_LABELS = {
  INCIDENT_CREATED: 'Incident declared',
  INCIDENT_STATUS_CHANGED: 'Status changed',
  INCIDENT_COMMENT_ADDED: 'Comment added',
  INCIDENT_RESPONDERS_CHANGED: 'Responders updated',
};

export function describeActivity(activity) {
  const label = ACTION_LABELS[activity.action] ?? activity.action;
  const meta = activity.metadata ?? {};
  if (activity.action === 'INCIDENT_STATUS_CHANGED' && meta.from && meta.to) {
    return { label, detail: `${meta.from} → ${meta.to}${meta.note ? ` — ${meta.note}` : ''}` };
  }
  if (activity.action === 'INCIDENT_CREATED' && meta.severity) return { label, detail: `Severity ${meta.severity}` };
  if (activity.action === 'INCIDENT_RESPONDERS_CHANGED') {
    const parts = [];
    if (meta.added?.length) parts.push(`+${meta.added.length} added`);
    if (meta.removed?.length) parts.push(`−${meta.removed.length} removed`);
    return { label, detail: parts.join(', ') };
  }
  return { label, detail: '' };
}
