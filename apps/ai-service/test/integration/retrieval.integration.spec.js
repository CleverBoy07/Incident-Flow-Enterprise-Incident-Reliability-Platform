/**
 * Runs knowledge ingestion + lexical retrieval against a DISPOSABLE PostgreSQL
 * database with the AI migrations applied:
 *   INTEGRATION_AI_DATABASE_URL=postgresql://...?schema=ai
 * Skipped when unset. Deletes knowledge rows for the test organizations.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const { PrismaClient } = require('../../generated/prisma');
const { KnowledgeService } = require('../../dist/knowledge/knowledge.service');

const url = process.env.INTEGRATION_AI_DATABASE_URL;

test.describe('knowledge retrieval (real PostgreSQL)', { skip: !url && 'set INTEGRATION_AI_DATABASE_URL' }, () => {
  let prisma;
  let knowledge;
  const orgs = ['itest-org-a', 'itest-org-b'];

  test.before(async () => {
    delete process.env.EMBEDDING_PROVIDER;
    prisma = new PrismaClient({ datasources: { db: { url } } });
    knowledge = new KnowledgeService(prisma);
    await prisma.knowledgeDocument.deleteMany({ where: { organizationId: { in: orgs } } });
    const doc = (fileId, title, content, org = 'itest-org-a', type = 'RUNBOOK') =>
      knowledge.ingest(org, 'tester', { fileId, title, content, updatedAt: new Date().toISOString() }, type, 'payments-api');
    await doc('f-db', 'Database failover runbook', 'When the primary Postgres database fails, promote the replica.\n\nCheck replication lag before promoting.');
    await doc('f-cache', 'Redis cache eviction', 'High memory on Redis causes key eviction and cache misses.\n\nIncrease maxmemory or tune TTLs.');
    await doc('f-pm', 'Checkout outage postmortem', 'Root cause: a deploy exhausted the database connection pool.\n\nMitigation: rolled back and raised pool size.', 'itest-org-a', 'POSTMORTEM');
    await doc('f-other', 'Other tenant database secrets', 'Database failover for another tenant. Promote replica.', 'itest-org-b');
  });
  test.after(async () => {
    await prisma.knowledgeDocument.deleteMany({ where: { organizationId: { in: orgs } } });
    await prisma.$disconnect();
  });

  test('stemmed keyword retrieval ranks the most relevant runbook first', async () => {
    const result = await knowledge.search('itest-org-a', { query: 'database failing over to replica', topK: 3 });
    assert.equal(result.status, 'SUCCESS');
    assert.equal(result.retrieval, 'lexical');
    assert.equal(result.results[0].title, 'Database failover runbook');
  });

  test('retrieval never crosses tenants', async () => {
    const result = await knowledge.search('itest-org-a', { query: 'failover replica promote', topK: 10 });
    assert.ok(result.results.length >= 1);
    assert.ok(result.results.every((r) => r.title !== 'Other tenant database secrets'));
  });

  test('document type filter applies', async () => {
    const result = await knowledge.search('itest-org-a', { query: 'database connection pool', documentType: 'POSTMORTEM', topK: 5 });
    assert.deepEqual(result.results.map((r) => r.title), ['Checkout outage postmortem']);
  });

  test('deleted documents disappear from retrieval', async () => {
    await knowledge.invalidateFile('f-cache', 'itest-org-a');
    const result = await knowledge.search('itest-org-a', { query: 'redis eviction memory', topK: 5 });
    assert.equal(result.results.length, 0);
  });

  test('queries with only stop words or punctuation return no results instead of erroring', async () => {
    const result = await knowledge.search('itest-org-a', { query: 'the and of ?!', topK: 5 });
    assert.equal(result.status, 'SUCCESS');
    assert.deepEqual(result.results, []);
  });
});
