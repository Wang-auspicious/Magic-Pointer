import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

test('mouse wiggle starts off on each launch and can be switched without pausing manual pointing', () => {
  const source = ts.createSourceFile('main.ts', readFileSync('electron/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
  const startup = source.statements.filter(node => {
    if (ts.isVariableStatement(node)) {
      return node.declarationList.declarations.some(item =>
        ['mouseShakeOverride', 'inputPaused'].includes(item.name.getText(source)));
    }
    if (ts.isFunctionDeclaration(node)) {
      return node.name?.text === 'currentPointerPollingPolicy';
    }
    return ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
      node.expression.arguments.some(arg => ts.isStringLiteral(arg) && arg.text === 'desktop-perception:set-wiggle');
  });
  const script = ts.transpile(startup.map(node => node.getText(source)).join('\n'), {target: ts.ScriptTarget.ES2022});
  for (let launch = 0; launch < 2; launch++) {
    let toggle: (sender: unknown, payload: {enabled: boolean}) => {ok: boolean};
    const context = vm.createContext({
      process: {env: {}},
      fabricSettings: {activation: {wake_mode: 'wiggle_hotkey', wiggle_enabled: true}},
      pointerPollingPolicy: require('../electron/pointer_polling_policy').pointerPollingPolicy,
      interactionEpisodes: {active: () => false},
      onboardingRequired: false,
      isDashboardSender: () => true,
      applyConfiguredWakeState() {},
      ipcMain: {handle: (_name: string, handler: typeof toggle) => { toggle = handler; }},
    });
    vm.runInContext(script, context);
    const detecting = () => vm.runInContext('currentPointerPollingPolicy().detectWiggle', context);
    assert.equal(detecting(), false);
    for (const enabled of [true, false, true]) {
      assert.equal(toggle!({}, {enabled}).ok, true);
      assert.equal(detecting(), enabled);
      assert.equal(vm.runInContext('inputPaused', context), false);
    }
  }
});
