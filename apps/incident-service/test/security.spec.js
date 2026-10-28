const assert = require('node:assert/strict');
const test = require('node:test');
const { JwtStrategy } = require('../dist/auth/jwt.strategy.js');

test('incident JWT strategy fails closed when the access secret is missing', () => {
  const previous = process.env.JWT_ACCESS_SECRET;
  delete process.env.JWT_ACCESS_SECRET;
  try {
    assert.throws(() => new JwtStrategy(), /JWT_ACCESS_SECRET is required/);
  } finally {
    if (previous === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = previous;
  }
});