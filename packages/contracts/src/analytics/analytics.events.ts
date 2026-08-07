import { z } from 'zod';

export const AnalyticsEvents = {
  METRIC_INGESTED: 'analytics.metric.ingested',
  SLA_BREACH_DETECTED: 'analytics.sla.breach_detected',
} as const;

export const MetricIngestedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(AnalyticsEvents.METRIC_INGESTED),
  payload: z.object({
    organizationId: z.string(),
    metricName: z.string(),
    value: z.number(),
    labels: z.record(z.string(), z.string()).default({}),
    measuredAt: z.string().datetime(),
  }),
});

export const SlaBreachDetectedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  type: z.literal(AnalyticsEvents.SLA_BREACH_DETECTED),
  payload: z.object({
    incidentId: z.string(),
    organizationId: z.string(),
    policyId: z.string(),
    thresholdMinutes: z.number().int().positive(),
    actualMinutes: z.number().int().nonnegative(),
  }),
});

export type MetricIngestedEvent = z.infer<typeof MetricIngestedEventSchema>;
export type SlaBreachDetectedEvent = z.infer<typeof SlaBreachDetectedEventSchema>;