import type { IncidentSeverity } from '../../types';

export default function SeverityBadge({ severity }: { severity: IncidentSeverity }) {
  return <span className={`badge badge-${severity.toLowerCase()}`}>{severity}</span>;
}
