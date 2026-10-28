/**
 * Regression: providers that inherit their constructor from an undecorated
 * base class get no `design:paramtypes`, and Nest silently injects
 * `undefined`. This broke every incident and git tool in production while
 * hand-constructed unit tests still passed.
 */
require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');

const modules = [
  require('../dist/tools/tool-framework.module').ToolFrameworkModule,
  require('../dist/investigation/investigation.module').InvestigationModule,
];

const arity = (cls) => {
  for (let k = cls; k && k !== Function.prototype; k = Object.getPrototypeOf(k)) if (k.length > 0) return k.length;
  return 0;
};

test('every DI provider with constructor dependencies has resolvable parameter metadata', () => {
  const broken = [];
  for (const mod of modules) {
    for (const provider of Reflect.getMetadata('providers', mod) ?? []) {
      const cls = provider?.useClass ?? provider;
      if (typeof cls !== 'function') continue;
      const needed = arity(cls);
      const meta = Reflect.getMetadata('design:paramtypes', cls);
      // A class with its own constructor has (possibly empty) metadata; only a
      // class that inherits a constructor needing arguments can lack it.
      if (meta ? meta.some((t) => t === undefined) : needed > 0) broken.push(cls.name);
    }
  }
  assert.deepEqual(broken, []);
});
