import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { KnowledgeDocumentStatus, KnowledgeDocumentType, Prisma } from '../../generated/prisma';
import { createLogger, withTimeout } from '@incident/shared';
import { PrismaService } from '../prisma/prisma.service';
import { redact } from '../tools/redaction';

export type KnowledgeSearch = { query: string; documentType?: string; service?: string; topK: number };
type FileText = { fileId: string; title: string; content: string; updatedAt: string };
const TYPES = Object.values(KnowledgeDocumentType);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const RRF_K = 60;

@Injectable()
export class KnowledgeService {
  private readonly logger = createLogger('ai-knowledge');
  constructor(private readonly prisma: PrismaService) {}

  static chunks(text: string, max = Number(process.env.AI_RAG_MAX_CHUNK_SIZE ?? 1800)) {
    const sections = text.replace(/\r\n/g, '\n').split(/\n{2,}/).map((value) => value.trim()).filter(Boolean);
    const chunks: string[] = [];
    let current = '';
    for (const section of sections) {
      if (section.length > max) {
        if (current) { chunks.push(current); current = ''; }
        for (let i = 0; i < section.length; i += max) chunks.push(section.slice(i, i + max));
      } else if (!current || current.length + section.length + 2 <= max) current = current ? `${current}\n\n${section}` : section;
      else { chunks.push(current); current = section; }
    }
    if (current) chunks.push(current);
    return chunks;
  }

  /**
   * Indexes a tenant document. Chunks are always stored so lexical retrieval
   * works without any external provider; embeddings are added when an
   * embedding provider is configured (status INDEXED) and are otherwise left
   * null (status PENDING_EMBEDDING, re-index later to backfill).
   */
  async ingest(organizationId: string, actorId: string, file: FileText, type: string, service?: string) {
    if (!TYPES.includes(type as KnowledgeDocumentType)) return { status: 'INVALID_INPUT', message: 'Unknown document type' };
    const safe = redact(file.content) as string;
    if (!safe.trim()) return { status: 'INVALID_INPUT', message: 'Knowledge document is empty after redaction' };
    const contentHash = hash(safe);
    const existing = await this.prisma.knowledgeDocument.findFirst({
      where: { fileId: file.fileId, organizationId, deletedAt: null },
      include: { chunks: { select: { contentHash: true } } },
    });
    if (existing?.contentHash === contentHash && existing.status === KnowledgeDocumentStatus.INDEXED) {
      return { status: 'SUCCESS', documentId: existing.id, duplicate: true, chunks: existing.chunks.length, retrieval: 'hybrid' };
    }
    const documentId = existing?.id ?? hash(`${organizationId}:${file.fileId}`);
    const chunks = KnowledgeService.chunks(safe);
    if (!chunks.length) return { status: 'INVALID_INPUT', message: 'Knowledge document has no usable text' };

    const embedded = await this.embed(chunks);
    const embeddings = 'status' in embedded ? null : embedded;
    const status = embeddings ? KnowledgeDocumentStatus.INDEXED : KnowledgeDocumentStatus.PENDING_EMBEDDING;
    const doc = { title: file.title, documentType: type as KnowledgeDocumentType, service, contentHash, status };

    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeDocument.upsert({
        where: { fileId: file.fileId },
        create: { id: documentId, organizationId, fileId: file.fileId, source: 'file-service', ...doc },
        update: { ...doc, deletedAt: null, version: { increment: 1 } },
      });
      await tx.knowledgeChunk.deleteMany({ where: { documentId } });
      await tx.knowledgeChunk.createMany({
        data: chunks.map((text, ordinal) => ({
          id: hash(`${documentId}:${ordinal}:${hash(text)}`),
          documentId,
          organizationId,
          ordinal,
          contentHash: hash(text),
          text,
          embedding: embeddings ? (embeddings[ordinal] as Prisma.InputJsonValue) : Prisma.DbNull,
        })),
      });
    });
    this.logger.info({ organizationId, actorId, documentId, chunks: chunks.length, embedded: Boolean(embeddings) }, 'Knowledge document indexed');
    return {
      status: 'SUCCESS',
      documentId,
      duplicate: false,
      chunks: chunks.length,
      retrieval: embeddings ? 'hybrid' : 'lexical',
      ...(embeddings ? {} : { message: 'Embedding provider not configured; document is searchable by keyword only' }),
    };
  }

  /**
   * Hybrid retrieval, always scoped to one organization:
   *  - lexical: PostgreSQL full-text ranking (OR of stemmed query terms)
   *  - semantic: cosine similarity over stored embeddings, when configured
   * fused with reciprocal-rank fusion (k = 60).
   */
  async search(organizationId: string, input: KnowledgeSearch) {
    const candidateLimit = Math.max(input.topK * 10, 50);
    const lexical = await this.lexicalSearch(organizationId, input, candidateLimit);

    const queryEmbedding = await this.embed([input.query]);
    const semantic = 'status' in queryEmbedding ? [] : await this.semanticSearch(organizationId, input, queryEmbedding[0], candidateLimit);

    const fused = new Map<string, { score: number; matchedBy: string[] }>();
    const addRanks = (ids: string[], label: string) =>
      ids.forEach((id, rank) => {
        const entry = fused.get(id) ?? { score: 0, matchedBy: [] };
        entry.score += 1 / (RRF_K + rank + 1);
        entry.matchedBy.push(label);
        fused.set(id, entry);
      });
    addRanks(lexical, 'lexical');
    addRanks(semantic, 'semantic');

    const top = [...fused.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, input.topK);
    if (top.length === 0) return { status: 'SUCCESS' as const, retrieval: semantic.length ? 'hybrid' : 'lexical', results: [] };

    const rows = await this.prisma.knowledgeChunk.findMany({
      where: { id: { in: top.map(([id]) => id) }, organizationId, document: { organizationId, deletedAt: null } },
      include: { document: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const maxContext = Number(process.env.AI_RAG_MAX_CONTEXT_SIZE ?? 6000);
    const results = top
      .filter(([id]) => byId.has(id))
      .map(([id, { score, matchedBy }]) => {
        const chunk = byId.get(id)!;
        return {
          documentId: chunk.documentId,
          title: chunk.document.title,
          documentType: chunk.document.documentType,
          service: chunk.document.service,
          chunkId: chunk.id,
          excerpt: chunk.text.slice(0, maxContext),
          relevance: Number(score.toFixed(5)),
          matchedBy,
          source: chunk.document.source,
          updatedAt: chunk.document.updatedAt.toISOString(),
          version: chunk.document.version,
        };
      });
    return { status: 'SUCCESS' as const, retrieval: 'status' in queryEmbedding ? 'lexical' : 'hybrid', results };
  }

  private async lexicalSearch(organizationId: string, input: KnowledgeSearch, limit: number): Promise<string[]> {
    const rows = await this.prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `WITH q AS (
         SELECT NULLIF(replace(plainto_tsquery('english', $2)::text, '&', '|'), '')::tsquery AS query
       )
       SELECT c.id
       FROM "KnowledgeChunk" c
       JOIN "KnowledgeDocument" d ON d.id = c."documentId", q
       WHERE c."organizationId" = $1 AND d."organizationId" = $1
         AND d."deletedAt" IS NULL AND d.status <> 'DELETED'
         AND ($3::text IS NULL OR d."documentType"::text = $3)
         AND ($4::text IS NULL OR d.service = $4)
         AND q.query IS NOT NULL
         AND to_tsvector('english', c.text) @@ q.query
       ORDER BY ts_rank_cd(to_tsvector('english', c.text), q.query) DESC, c.id
       LIMIT $5`,
      organizationId,
      input.query.slice(0, 1000),
      input.documentType ?? null,
      input.service ?? null,
      limit,
    );
    return rows.map((row) => row.id);
  }

  private async semanticSearch(organizationId: string, input: KnowledgeSearch, query: number[], limit: number): Promise<string[]> {
    const where: Prisma.KnowledgeChunkWhereInput = {
      organizationId,
      embedding: { not: Prisma.DbNull },
      document: {
        organizationId,
        status: KnowledgeDocumentStatus.INDEXED,
        deletedAt: null,
        ...(input.documentType ? { documentType: input.documentType as KnowledgeDocumentType } : {}),
        ...(input.service ? { service: input.service } : {}),
      },
    };
    // Brute-force cosine over a bounded, most-recent-first candidate set.
    // Scaling path: pgvector column + HNSW index (see docs/ai-architecture.md).
    const candidates = await this.prisma.knowledgeChunk.findMany({
      where,
      select: { id: true, embedding: true },
      orderBy: [{ document: { updatedAt: 'desc' } }, { ordinal: 'asc' }],
      take: Number(process.env.AI_RAG_MAX_CANDIDATES ?? 2000),
    });
    return candidates
      .map((chunk) => ({ id: chunk.id, relevance: cosine(query, chunk.embedding) }))
      .filter((item): item is { id: string; relevance: number } => item.relevance !== null)
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, limit)
      .map((item) => item.id);
  }

  async invalidateFile(fileId: string, organizationId: string) {
    await this.prisma.knowledgeDocument.updateMany({ where: { fileId, organizationId, deletedAt: null }, data: { status: KnowledgeDocumentStatus.DELETED, deletedAt: new Date() } });
  }

  private async embed(texts: string[]): Promise<number[][] | { status: 'NOT_CONFIGURED' | 'UNAVAILABLE' | 'TIMEOUT'; message: string }> {
    const baseUrl = process.env.EMBEDDING_BASE_URL?.replace(/\/$/, ''); const apiKey = process.env.EMBEDDING_API_KEY; const model = process.env.EMBEDDING_MODEL;
    if (process.env.EMBEDDING_PROVIDER !== 'openai-compatible' || !baseUrl || !apiKey || !model) return { status: 'NOT_CONFIGURED', message: 'Embedding provider is not configured' };
    try {
      const body = await withTimeout(() => fetch(`${baseUrl}/embeddings`, { method: 'POST', headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ model, input: texts }) }).then(async (response) => response.ok ? response.json() : Promise.reject(new Error(`Embedding provider returned ${response.status}`))), Number(process.env.AI_RAG_TIMEOUT_MS ?? 5000), 'Embedding request timed out') as { data?: Array<{ embedding?: number[] }> };
      const embeddings = body.data?.map((item) => item.embedding).filter((item): item is number[] => Array.isArray(item) && item.every(Number.isFinite));
      if (!embeddings || embeddings.length !== texts.length) return { status: 'UNAVAILABLE', message: 'Embedding provider returned an invalid response' };
      return embeddings;
    } catch (error) { return { status: error instanceof Error && error.message.includes('timed out') ? 'TIMEOUT' : 'UNAVAILABLE', message: 'Embedding provider is unavailable' }; }
  }
}

function cosine(query: number[], value: unknown): number | null {
  if (!Array.isArray(value) || value.length !== query.length || !value.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  let dot = 0; let left = 0; let right = 0;
  for (let i = 0; i < query.length; i++) { dot += query[i] * value[i]; left += query[i] ** 2; right += value[i] ** 2; }
  return left && right ? dot / Math.sqrt(left * right) : null;
}
