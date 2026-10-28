import type { IncidentActivity, IncidentStatus } from '../types';
export const STATUS_TRANSITIONS: Record<IncidentStatus, IncidentStatus[]>;
export function nextStatuses(status: IncidentStatus): IncidentStatus[];
export function describeActivity(activity: Pick<IncidentActivity, 'action'> & { metadata?: unknown }): { label: string; detail: string };
