const assert = require('node:assert/strict');
const test = require('node:test');
const { checkUpload, normalizeContentType, sanitizeFileName } = require('../dist/files/file-validation.js');
const { FilesService } = require('../dist/files/files.service.js');

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

test('allowlisted text and correctly signed binary files pass', () => {
  assert.deepEqual(checkUpload(Buffer.from('# Runbook\nrestart pods'), 'text/markdown'), { ok: true, contentType: 'text/markdown' });
  assert.equal(checkUpload(png, 'image/png').ok, true);
  assert.equal(checkUpload(Buffer.from('%PDF-1.7 ...'), 'application/pdf').ok, true);
});

test('declared type must match the bytes (spoofed PNG / HTML disguised as text are rejected)', () => {
  assert.equal(checkUpload(Buffer.from('<script>alert(1)</script>'), 'image/png').ok, false);
  assert.equal(checkUpload(Buffer.from('<html></html>'), 'text/html').ok, false);
  assert.equal(checkUpload(Buffer.from([0x41, 0x00, 0x42]), 'text/plain').ok, false);
  assert.equal(checkUpload(Buffer.from([0xff, 0xfe, 0xfd]), 'text/plain').ok, false);
  assert.equal(checkUpload(Buffer.alloc(0), 'text/plain').ok, false);
  assert.equal(checkUpload(Buffer.from('MZ'), 'application/x-msdownload').ok, false);
});

test('content type is inferred from extension only when the browser sends none', () => {
  assert.equal(normalizeContentType('application/octet-stream', 'runbook.MD'), 'text/markdown');
  assert.equal(normalizeContentType('', 'values.yml'), 'application/yaml');
  assert.equal(normalizeContentType('image/png; charset=binary', 'x.png'), 'image/png');
});

test('file names cannot traverse paths or inject headers', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), '.._.._etc_passwd');
  assert.equal(sanitizeFileName('a"\r\nX-Evil: 1.txt'), 'a___X-Evil_ 1.txt');
  assert.equal(sanitizeFileName(''), 'file');
});

test('upload stores server-derived metadata under the caller tenant', async () => {
  let created;
  let putKey;
  const service = new FilesService({ fileObject: { create: async ({ data }) => { created = data; return data; } } });
  service.client = { putObject: async (_b, key) => { putKey = key; return { etag: 'etag-from-store' }; } };
  await service.upload({ originalname: 'notes.md', mimetype: 'text/markdown', buffer: Buffer.from('hello') }, 'org-a', 'user-a', 'inc-1');
  assert.equal(created.organizationId, 'org-a');
  assert.equal(created.uploadedByUserId, 'user-a');
  assert.equal(created.sizeBytes, 5);
  assert.equal(created.etag, 'etag-from-store');
  assert.equal(created.status, 'UPLOADED');
  assert.ok(putKey.startsWith('org-a/inc-1/'));
});

test('upload rejects invalid bytes before anything is written to storage', async () => {
  let writes = 0;
  const service = new FilesService({ fileObject: { create: async () => { writes++; } } });
  service.client = { putObject: async () => { writes++; } };
  await assert.rejects(service.upload({ originalname: 'x.png', mimetype: 'image/png', buffer: Buffer.from('not a png') }, 'org-a', 'u'), /does not match/);
  await assert.rejects(service.upload(undefined, 'org-a', 'u'), /"file" is required/);
  assert.equal(writes, 0);
});

test('presigned completion trusts the object store size, not the client', async () => {
  const updates = [];
  const service = new FilesService({ fileObject: {
    findFirst: async () => ({ id: 'f', status: 'INITIATED', bucket: 'b', objectKey: 'k', metadata: {} }),
    update: async ({ data }) => updates.push(data),
  } });
  service.client = { statObject: async () => ({ size: 1234, etag: 'real' }) };
  await service.completeUpload({ fileId: 'f', etag: 'fake', sizeBytes: 1 }, 'org-a');
  assert.equal(updates[0].sizeBytes, 1234);
  assert.equal(updates[0].etag, 'real');

  service.client = { statObject: async () => { throw new Error('NotFound'); } };
  await assert.rejects(service.completeUpload({ fileId: 'f' }, 'org-a'), /not found in storage/);
});

test('uploads require an active subscription (402), checked before storage is touched', async () => {
  let writes = 0;
  const service = new FilesService({ fileObject: { create: async () => { writes++; } } });
  service.client = { putObject: async () => { writes++; } };
  service.entitlements = { check: async () => ({ active: false, checked: true, reason: 'payment_failed' }) };
  await assert.rejects(service.upload({ originalname: 'n.md', mimetype: 'text/markdown', buffer: Buffer.from('x') }, 'org-a', 'u'), (e) => e.getStatus() === 402 && /payment failed/.test(e.message));
  assert.equal(writes, 0);
});
