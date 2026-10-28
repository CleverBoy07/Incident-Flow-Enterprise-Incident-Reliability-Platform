# Entity Relationship Design

Each service owns its own schema. IDs such as `organizationId`, `userId`, and `incidentId` are intentionally stored as scalar references across service boundaries; no database-level foreign keys are created between services.

## Auth Service

```mermaid
erDiagram
  ORGANIZATION ||--o{ USER : contains
  ORGANIZATION ||--o{ TEAM : owns
  TEAM ||--o{ TEAM_MEMBER : has
  USER ||--o{ TEAM_MEMBER : joins

  ORGANIZATION { string id PK
                 string name
                 string slug UK
                 datetime deletedAt }
  USER { string id PK
         string email UK
         string passwordHash
         string role
         string organizationId FK
         boolean isActive }
  TEAM { string id PK
         string name
         string organizationId FK }
  TEAM_MEMBER { string id PK
                string teamId FK
                string userId FK }
```

## Incident Service

```mermaid
erDiagram
  SERVICE ||--o{ INCIDENT : owns
  INCIDENT ||--o{ INCIDENT_RESPONDER : assigns
  INCIDENT ||--o{ INCIDENT_COMMENT : has
  INCIDENT ||--o{ INCIDENT_ATTACHMENT : has
  INCIDENT ||--o{ INCIDENT_ACTIVITY : records

  SERVICE { string id PK
            string organizationId
            string slug
            boolean isActive }
  INCIDENT { string id PK
             string organizationId
             string serviceId FK
             string severity
             string status
             string createdByUserId
             datetime acknowledgedAt
             datetime mitigatedAt
             datetime resolvedAt
             datetime closedAt }
  INCIDENT_RESPONDER { string id PK
                       string incidentId FK
                       string userId }
  INCIDENT_COMMENT { string id PK
                     string incidentId FK
                     string authorUserId
                     string message }
  INCIDENT_ATTACHMENT { string id PK
                        string incidentId FK
                        string fileUrl
                        string contentType
                        int sizeBytes }
  INCIDENT_ACTIVITY { string id PK
                      string incidentId FK
                      string actorUserId
                      string action
                      json metadata }
```

An incident belongs to one local `Service`, while users remain owned by Auth. The incident database records the user IDs needed for responsibility and audit without coupling to Auth's user table.

## Notification, Analytics, Audit, and File Services

```mermaid
erDiagram
  INCIDENT_PROJECTION ||--o| INCIDENT_METRIC : has

  NOTIFICATION { string id PK
                 string organizationId
                 string recipientUserId
                 string channel
                 string status
                 int retryCount }
  INCIDENT_PROJECTION { string id PK
                        string organizationId
                        string severity
                        string status
                        datetime createdAtEvent }
  INCIDENT_METRIC { string incidentId PK
                    int mttaMinutes
                    int mttrMinutes
                    int timeToMitigate
                    boolean breachedSla }
  DAILY_AGGREGATE { string id PK
                    string organizationId
                    datetime date
                    int incidentsCreated
                    int incidentsResolved }
  AUDIT_LOG { string id PK
              string eventId UK
              string organizationId
              string action
              string entityType
              string entityId
              datetime occurredAt }
  FILE_OBJECT { string id PK
                string organizationId
                string incidentId
                string objectKey UK
                string bucket
                string status }
```

Analytics and Audit both include an `EventCheckpoint` table keyed by event ID to make their RabbitMQ consumers idempotent. `FileObject.incidentId` is a logical reference to the Incident service; binary data remains in MinIO.

## Lifecycle and Retention

Primary business records use timestamps and most mutable records include `deletedAt` for soft deletion. Incident status progresses through `OPEN`, `ACKNOWLEDGED`, `INVESTIGATING`, `MITIGATED`, `RESOLVED`, and `CLOSED`. The schema records acknowledgement, mitigation, resolution, and closure timestamps for analytics calculations.


## Additions on 2026-10-28

- **auth.User.tokenVersion** `INT NOT NULL DEFAULT 0` — embedded in refresh tokens; incremented on logout,
  deactivation, and role change to revoke sessions.
- **incident.OutboxEvent** and **notification.OutboxEvent** — `id` (event id, PK), `aggregateType`,
  `aggregateId`, `organizationId`, `type`, `payload JSONB`, `occurredAt`, `createdAt`, `availableAt`,
  `attempts`, `lockedUntil`, `lockedBy`, `publishedAt`, `deadAt`, `lastError`. Indexes:
  `(publishedAt, deadAt, availableAt, createdAt)` for relay claims and `(aggregateId, createdAt)`.
- **notification.Notification.deliveryLockedUntil** — delivery lease preventing concurrent double sends.

`auth.OtpChallenge` is no longer used by any endpoint; it is retained because dropping it would be a
destructive migration.
