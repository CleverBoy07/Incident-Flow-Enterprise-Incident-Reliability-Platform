# Phase 7 — Tenant-Safe RAG / Operational Knowledge

## Discovery

No Qdrant, pgvector, Pinecone, Weaviate, Milvus, Elasticsearch/OpenSearch, embedding provider, runbook store, postmortem store, or existing knowledge index was found. The sole real candidate source is organization-owned uploaded files in File Service/MinIO. Historical incident semantic retrieval is not configured.

## Implemented path

Owners and admins can request indexing of an existing uploaded text file through `POST /knowledge/files/:fileId/index`. AI Service calls a private File Service endpoint with the dedicated AI token and the authenticated user's organization. File Service filters the file by organization and non-deleted `UPLOADED` status, allows only text/JSON/YAML content, and enforces a byte cap. File Service synchronously invalidates the associated knowledge record before soft deletion; if AI invalidation is unavailable or rejected, it refuses deletion rather than leave stale tenant data retrievable.

Content is redacted before hashing, chunking, embedding, and persistence. Chunk IDs are deterministic hashes of document identity, ordinal, and chunk content. Re-ingesting unchanged indexed content is idempotent. Changed content replaces the document's chunks transactionally. Document and chunk records are tenant-owned in the AI database; there are no cross-service database joins.

The PostgreSQL AI schema stores embeddings as JSON and performs bounded cosine ranking only after its database query filters `organizationId`, document status, document type, and service. This is a modest-corpus vector store, not a replacement for a dedicated vector database. It returns only concise excerpts and provenance, never raw vectors.

## Embeddings and retrieval

`EMBEDDING_PROVIDER=openai-compatible` plus `EMBEDDING_BASE_URL`, `EMBEDDING_MODEL`, and `EMBEDDING_API_KEY` enables real calls to the provider's `/embeddings` API. No placeholder vectors, scores, documents, or historical incidents are created. Without that configuration, ingestion/search return `NOT_CONFIGURED`.

`knowledge.search` runs through the Phase 3 registry, validation, policy, executor, redaction, result cap, and ToolCall audit path. The model can submit only query, optional type/service filters, and a bounded `topK`; organization and access scope come exclusively from the investigation context. Successful results are attributed as `HISTORICAL_KNOWLEDGE` evidence and marked untrusted context.

## Security and limits

- Organization-level access is the safest available model; there is no document-level ACL schema.
- Ingestion is limited to organization owners/admins. Retrieval inherits the server-derived investigation organization.
- `AI_RAG_TOP_K=5`, `AI_RAG_MAX_QUERY_SIZE=1000`, `AI_RAG_MAX_CHUNK_SIZE=1800`, `AI_RAG_MAX_CONTEXT_SIZE=6000`, `AI_RAG_MAX_DOCUMENT_BYTES=1000000`, `AI_RAG_MAX_CANDIDATES=500`, and `AI_RAG_TIMEOUT_MS=5000` are server controls.
- Retrieved material is explicitly presented to the provider as untrusted reference content. It cannot override system instructions, tool authorization, tenant boundaries, or investigation limits; historical knowledge can suggest hypotheses but cannot prove a current incident cause.

## Limitations / NOT_CONFIGURED

PDF/Office extraction, historical incident indexing, a dedicated vector database, document-level ACLs, and an embedding provider are not configured. File deletion depends on the AI service being reachable by File Service; it deliberately fails closed otherwise. No frontend change was necessary because the existing investigation evidence panel can render source-attributed evidence.
