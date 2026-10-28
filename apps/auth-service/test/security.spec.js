const assert = require('node:assert/strict');
const test = require('node:test');
const { JwtStrategy } = require('../dist/auth/stratergies/jwt.strategy.js');

test('auth JWT strategy fails closed when the access secret is missing', () => {
  const previous = process.env.JWT_ACCESS_SECRET;
  delete process.env.JWT_ACCESS_SECRET;
  try {
    assert.throws(() => new JwtStrategy({ get: () => undefined }), /JWT_ACCESS_SECRET is required/);
  } finally {
    if (previous === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = previous;
  }
});