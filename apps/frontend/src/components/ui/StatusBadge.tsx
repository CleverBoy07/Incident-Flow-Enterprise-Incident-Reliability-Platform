import type { IncidentStatus } from '../../types';

export default function StatusBadge({ status }: { status: IncidentStatus }) {
  return <span className={`badge badge-status is-${status.toLowerCase()}`}>{status}</span>;
}
