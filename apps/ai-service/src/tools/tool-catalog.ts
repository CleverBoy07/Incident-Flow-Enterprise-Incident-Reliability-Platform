export type AiToolDefinition = {
  name: string;
  description: string;
  access: 'read';
  requiresApproval: false;
};

export const INCIDENT_EVENT_TOOL: AiToolDefinition = {
  name: 'incident.event',
  description: 'Reads the incident event that started an investigation.',
  access: 'read',
  requiresApproval: false
};

export const INCIDENT_STATUS_EVENT_TOOL: AiToolDefinition = {
  name: 'incident.status_changed',
  description: 'Reads a status transition emitted by the incident service.',
  access: 'read',
  requiresApproval: false
};

export const READ_ONLY_TOOL_CATALOG: AiToolDefinition[] = [INCIDENT_EVENT_TOOL, INCIDENT_STATUS_EVENT_TOOL];