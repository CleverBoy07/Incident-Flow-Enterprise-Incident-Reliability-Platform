const assert = require('node:assert/strict');
const test = require('node:test');
const { FilesService } = require('../dist/files/files.service.js');

test('file download lookup is tenant-scoped', async () => {
  let where;
  const service = new FilesService({
    fileObject: {
      findFirst: async (args) => { where = args.where; return null; },
    },
  });

  await assert.rejects(() => service.getDownloadUrl('file-1', 'authenticated-org'), /file not found/);
  assert.deepEqual(where, { id: 'file-1', organizationId: 'authenticated-org' });
});