const assert = require('node:assert/strict');
const test = require('node:test');
const { KnowledgeService } = require('../dist/knowledge/knowledge.service');
const { InvestigationService } = require('../dist/investigation/investigation.service');

function fakePrisma({ lexicalIds = [], chunks = [] } = {}) {
  const calls = { raw: [], findMany: [] };
  return {
    calls,
    $queryRawUnsafe: async (sql, ...values) => { calls.raw.push({ sql, values }); return lexicalIds.map((id) => ({ id })); },
    knowledgeChunk: {
      findMany: async (args) => {
        calls.findMany.push(args);
        if (args.where.id) return chunks.filter((c) => args.where.id.in.includes(c.id));
        return chunks.filter((c) => c.embedding);
      },
    },
  };
}

const chunk = (id, embedding = null) => ({
  id, documentId: `doc-${id}`, text: `text ${id}`, embedding, organizationId: 'org-a',
  document: { title: `Runbook ${id}`, documentType: 'RUNBOOK', service: 'api', source: 'file-service', updatedAt: new Date(), version: 1 },
});

test('without an embedding provider retrieval falls back to tenant-scoped lexical search', async () => {
  delete process.env.EMBEDDING_PROVIDER;
  const prisma = fakePrisma({ lexicalIds: ['c2', 'c1'], chunks: [chunk('c1'), chunk('c2')] });
  const result = await new KnowledgeService(prisma).search('org-a', { query: 'database failover', topK: 5 });
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.retrieval, 'lexical');
  assert.deepEqual(result.results.map((r) => r.chunkId), ['c2', 'c1']);
  assert.deepEqual(result.results[0].matchedBy, ['lexical']);
  // Tenant scope is a bound parameter, never interpolated.
  assert.equal(prisma.calls.raw[0].values[0], 'org-a');
  assert.match(prisma.calls.raw[0].sql, /c\."organizationId" = \$1 AND d\."organizationId" = \$1/);
  assert.equal(prisma.calls.findMany[0].where.organizationId, 'org-a');
});

test('query text is passed as a parameter (no SQL injection surface)', async () => {
  const prisma = fakePrisma();
  await new KnowledgeService(prisma).search('org-a', { query: "x'); DROP TABLE \"KnowledgeChunk\";--", topK: 3 });
  assert.ok(!prisma.calls.raw[0].sql.includes('DROP TABLE'));
  assert.equal(prisma.calls.raw[0].values[1], "x'); DROP TABLE \"KnowledgeChunk\";--");
});

test('hybrid retrieval fuses lexical and semantic ranks (documents found by both rank first)', async () => {
  process.env.EMBEDDING_PROVIDER = 'openai-compatible';
  process.env.EMBEDDING_BASE_URL = 'http://embeddings.test';
  process.env.EMBEDDING_API_KEY = 'k';
  process.env.EMBEDDING_MODEL = 'm';
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ data: [{ embedding: [1, 0] }] }) });
  try {
    const prisma = fakePrisma({
      lexicalIds: ['only-lexical', 'both'],
      chunks: [chunk('only-lexical'), chunk('both', [0.9, 0.1]), chunk('only-semantic', [1, 0])],
    });
    const result = await new KnowledgeService(prisma).search('org-a', { query: 'q', topK: 3 });
    assert.equal(result.retrieval, 'hybrid');
    assert.equal(result.results[0].chunkId, 'both');
    assert.deepEqual(result.results[0].matchedBy.sort(), ['lexical', 'semantic']);
    assert.equal(result.results.length, 3);
  } finally {
    global.fetch = originalFetch;
    delete process.env.EMBEDDING_PROVIDER;
  }
});

test('ingest stores chunks for keyword search even when embeddings are unavailable', async () => {
  delete process.env.EMBEDDING_PROVIDER;
  const created = [];
  const prisma = {
    knowledgeDocument: { findFirst: async () => null, upsert: async ({ create }) => create },
    knowledgeChunk: { deleteMany: async () => {}, createMany: async ({ data }) => created.push(...data) },
    $transaction: async (fn) => fn(prisma),
  };
  const result = await new KnowledgeService(prisma).ingest('org-a', 'u', { fileId: 'f', title: 'Runbook', content: 'Restart the pod.\n\nThen check replication lag.', updatedAt: '' }, 'RUNBOOK');
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.retrieval, 'lexical');
  assert.ok(created.length >= 1);
  assert.ok(created.every((c) => c.organizationId === 'org-a'));
});

test('ingest redacts secrets before anything is stored', async () => {
  const created = [];
  const prisma = {
    knowledgeDocument: { findFirst: async () => null, upsert: async () => {} },
    knowledgeChunk: { deleteMany: async () => {}, createMany: async ({ data }) => created.push(...data) },
    $transaction: async (fn) => fn(prisma),
  };
  await new KnowledgeService(prisma).ingest('org-a', 'u', { fileId: 'f', title: 't', content: 'password=hunter2 api_key=sk-live-abc123', updatedAt: '' }, 'RUNBOOK');
  assert.ok(!created.some((c) => /hunter2|sk-live-abc123/.test(c.text)));
});

test('a stale RUNNING investigation (crashed worker) can be restarted; a fresh one cannot', async () => {
  const base = { id: 'inv', status: 'RUNNING' };
  const make = (startedAt) => new InvestigationService({
    investigation: {
      findUnique: async () => ({ ...base, startedAt }),
      upsert: async () => ({ ...base, startedAt: new Date() }),
    },
  }, {}, {});
  const input = { organizationId: 'org-a', incidentId: 'i' };
  assert.equal((await make(new Date()).begin(input)).shouldRun, false);
  assert.equal((await make(new Date(Date.now() - 60 * 60_000)).begin(input)).shouldRun, true);
});

test('manual investigations require an active subscription (402)', async () => {
  let fetched = false;
  const service = new InvestigationService({}, {}, { get: async () => { fetched = true; } });
  service.entitlements = { check: async () => ({ active: false, checked: true, reason: 'trial_ended' }) };
  await assert.rejects(service.startForUser({ orgId: 'org-a', sub: 'u', role: 'OWNER' }, 'inc'), (e) => e.getStatus() === 402);
  assert.equal(fetched, false);
});
