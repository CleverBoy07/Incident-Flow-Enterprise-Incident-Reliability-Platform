import { z } from 'zod';
import { IncidentSeverity, IncidentStatus } from '../common/enums';

export const CreateIncidentRequestSchema = z.object({
  title: z.string().min(5).max(200),
  description: z.string().min(10).max(5000),
  severity: z.nativeEnum(IncidentSeverity),
  serviceId: z.string().min(8),
  responderIds: z.array(z.string().min(8)).default([]),
  tags: z.array(z.string().min(1).max(40)).default([]),
});

export const UpdateIncidentStatusRequestSchema = z.object({
  status: z.nativeEnum(IncidentStatus),
  note: z.string().min(2).max(1000).optional(),
});

export const AddIncidentCommentRequestSchema = z.object({
  incidentId: z.string().min(8),
  message: z.string().min(1).max(2000),
});

export const IncidentResponseSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  title: z.string(),
  description: z.string(),
  severity: z.nativeEnum(IncidentSeverity),
  status: z.nativeEnum(IncidentStatus),
  serviceId: z.string(),
  createdByUserId: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type CreateIncidentRequest = z.infer<typeof CreateIncidentRequestSchema>;
export type UpdateIncidentStatusRequest = z.infer<typeof UpdateIncidentStatusRequestSchema>;
export type AddIncidentCommentRequest = z.infer<typeof AddIncidentCommentRequestSchema>;
export type IncidentResponse = z.infer<typeof IncidentResponseSchema>;