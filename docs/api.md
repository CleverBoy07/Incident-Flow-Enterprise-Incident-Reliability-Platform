# HTTP API

Nginx is the external entry point. Direct service routes below are relative to `http://localhost` when running Compose. The API gateway separately exposes `/api/v1`, `/api/docs`, and `/api/v1/health` on port 8080.

## Auth

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/auth/register` | Register a user and organization membership |
| `POST` | `/auth/login` | Obtain JWT credentials |
| `GET` | `/auth/me` | Return the authenticated user |

`GET /auth/me` requires `Authorization: Bearer <access-token>`.

## Incidents

All incident routes require a bearer token. Create, status change, and comment operations are role-restricted; available roles are `OWNER`, `ADMIN`, `RESPONDER`, and `VIEWER`.

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/incidents/` | Create an incident |
| `GET` | `/incidents/` | List incidents with optional filters and pagination |
| `GET` | `/incidents/{incidentId}` | Get incident details, comments, attachments, and activity |
| `PATCH` | `/incidents/{incidentId}/status` | Change incident status |
| `POST` | `/incidents/{incidentId}/comments` | Add a comment |
| `GET` | `/incidents/{incidentId}/activity` | List incident activity |

Creation requires an `x-idempotency-key` header. A successful request includes `x-correlation-id`; send one in the request to preserve a caller-provided trace ID.

```json
{
  "title": "Checkout requests are failing",
  "description": "5xx responses exceed the service error budget.",
  "severity": "SEV2",
  "serviceId": "service_12345678",
  "responderIds": ["user_12345678"],
  "tags": ["checkout", "production"]
}
```

The accepted incident statuses are `OPEN`, `ACKNOWLEDGED`, `INVESTIGATING`, `MITIGATED`, `RESOLVED`, and `CLOSED`. A status update accepts `status` and optional `note`.

## Notifications

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/notifications/` | Queue a notification |
| `GET` | `/notifications/?limit=50` | List recent notifications |

```json
{
  "organizationId": "org_12345678",
  "recipientUserId": "user_12345678",
  "channel": "EMAIL",
  "subject": "Incident acknowledged",
  "message": "The incident has been acknowledged.",
  "metadata": { "incidentId": "incident_123" }
}
```

Supported contract channels are `EMAIL`, `SMS`, `SLACK`, `WEBHOOK`, and `IN_APP`; the current provider implementation dispatches email, webhook, and in-app notifications. A queued request returns `{ "success": true, "id": "...", "status": "QUEUED" }`.

## Analytics and Audit

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/analytics/overview?organizationId=...` | Aggregated incident metrics |
| `GET` | `/analytics/incidents?organizationId=...&limit=50` | Incident projections and metrics |
| `GET` | `/analytics/daily?organizationId=...&days=14` | Daily aggregates |
| `GET` | `/audit/` | Filtered audit log entries |

Analytics and audit results are event-driven projections and can lag the Incident service briefly.

## Files

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/files/initiate-upload` | Create metadata and a MinIO upload request |
| `POST` | `/files/complete-upload` | Mark an upload complete |
| `GET` | `/files/{fileId}/download-url` | Obtain a signed download URL |
| `GET` | `/files/?organizationId=...&incidentId=...` | List an incident's files |
| `DELETE` | `/files/{fileId}?organizationId=...` | Soft-delete a file record |

## Health and Realtime

- `GET /healthz`: Nginx edge health response.
- `GET /api/v1/health`: API gateway health response.
- `GET /health` on each service port: service health response.
- Socket.IO clients can connect to the Incident service namespace `/incidents`. The service emits `incident.created`, `incident.updated`, and `incident.comment.added`.

## Errors

The API gateway returns structured error responses with `success`, `statusCode`, `path`, `method`, `message`, and `timestamp`. Individual services use NestJS validation with whitelist and forbidden-extra-property handling, so clients should send only documented fields and valid enum values.
