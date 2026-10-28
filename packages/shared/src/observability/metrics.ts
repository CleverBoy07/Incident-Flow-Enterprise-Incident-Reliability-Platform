import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * Process-wide Prometheus registry. Labels are deliberately low-cardinality:
 * never put organization, user, or entity ids in a label.
 */
export const registry = new Registry();
let defaultsCollected = false;

export const metrics = {
  httpRequests: new Counter({
    name: 'incidentflow_http_requests_total',
    help: 'HTTP requests by route template, method, and status class',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [registry],
  }),
  httpDuration: new Histogram({
    name: 'incidentflow_http_request_duration_seconds',
    help: 'HTTP request latency',
    labelNames: ['method', 'route'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  }),
  eventsPublished: new Counter({
    name: 'incidentflow_events_published_total',
    help: 'Domain events confirmed by the broker',
    labelNames: ['type'] as const,
    registers: [registry],
  }),
  eventsConsumed: new Counter({
    name: 'incidentflow_events_consumed_total',
    help: 'Domain event deliveries by outcome (success, retry, dead_lettered)',
    labelNames: ['queue', 'type', 'outcome'] as const,
    registers: [registry],
  }),
  eventHandlerSeconds: new Histogram({
    name: 'incidentflow_event_handler_duration_seconds',
    help: 'Successful event handler latency',
    labelNames: ['queue'] as const,
    buckets: [0.005, 0.025, 0.1, 0.5, 1, 5, 30],
    registers: [registry],
  }),
  outboxPending: new Gauge({
    name: 'incidentflow_outbox_pending_events',
    help: 'Outbox rows not yet published (excluding dead rows)',
    labelNames: ['service'] as const,
    registers: [registry],
  }),
  outboxOldestPendingSeconds: new Gauge({
    name: 'incidentflow_outbox_oldest_pending_age_seconds',
    help: 'Age of the oldest unpublished outbox row',
    labelNames: ['service'] as const,
    registers: [registry],
  }),
  entitlementChecks: new Counter({
    name: 'incidentflow_entitlement_checks_total',
    help: 'Billing entitlement checks by outcome (active, inactive, fail_open)',
    labelNames: ['outcome'] as const,
    registers: [registry],
  }),
  outboxDispatched: new Counter({
    name: 'incidentflow_outbox_dispatch_total',
    help: 'Outbox dispatch attempts by outcome (published, failed, dead)',
    labelNames: ['service', 'outcome'] as const,
    registers: [registry],
  }),
};

type Req = { method: string; route?: { path?: string }; baseUrl?: string; path?: string };
type Res = { statusCode: number; on(event: 'finish', fn: () => void): void; setHeader(k: string, v: string): void; end(body: string): void; status?(code: number): Res };
type ExpressLike = {
  use(fn: (req: Req, res: Res, next: () => void) => void): void;
  get(path: string, fn: (req: Req, res: Res) => void): void;
};

/**
 * Adds request instrumentation and a `/metrics` endpoint to an Express app
 * (Nest: `app.getHttpAdapter().getInstance()`). `/metrics` is served on the
 * service port only; the edge proxy never routes it publicly.
 */
export function installMetrics(app: ExpressLike, service: string): void {
  if (!defaultsCollected) {
    registry.setDefaultLabels({ service });
    collectDefaultMetrics({ register: registry });
    defaultsCollected = true;
  }
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      if (req.path === '/metrics') return;
      const route = req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : 'unmatched';
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      metrics.httpRequests.inc({ method: req.method, route, status: `${Math.floor(res.statusCode / 100)}xx` });
      metrics.httpDuration.observe({ method: req.method, route }, seconds);
    });
    next();
  });
  app.get('/metrics', async (_req, res) => {
    res.setHeader('Content-Type', registry.contentType);
    res.end(await registry.metrics());
  });
}
