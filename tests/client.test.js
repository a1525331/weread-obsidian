import test from 'node:test';
import assert from 'node:assert/strict';

test('浏览器模块注册 sidebar.panellist 与 main', async () => {
  let definition;
  globalThis.window = {
    __ModuleLoader__: {
      load(value) { definition = value; },
    },
  };
  await import(`../client.js?test=${Date.now()}`);
  assert.equal(definition.id, 'weread-obsidian');
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
  };
  const plugin = definition.factory((id) => {
    assert.equal(id, 'react');
    return React;
  });
  assert.deepEqual(plugin.inject, ['slots']);
  const registrations = [];
  const ctx = {
    slots: {
      inject(name, callback) { registrations.push({ phase: 'inject', name, callback }); },
      register(entry, component) { registrations.push({ phase: 'register', entry, component }); },
    },
  };
  plugin.apply(ctx);
  assert.equal(registrations.filter((item) => item.phase === 'inject').length, 2);
  for (const item of registrations.filter((entry) => entry.phase === 'inject')) item.callback();
  const main = registrations.find((item) => item.entry?.name === 'main');
  const sidebar = registrations.find((item) => item.entry?.name === 'sidebar.panellist');
  assert.equal(main.entry.key, 'weread-obsidian');
  assert.equal(sidebar.entry.id, 'weread-obsidian');
});
