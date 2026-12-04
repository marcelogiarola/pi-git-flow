import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCommand } from '../src/guard.ts';

const PROTECTED = ['master', 'main', 'homolog'];

test('comandos inofensivos passam', () => {
  for (const command of [
    'git status',
    'git add -A',
    'git commit -m "feat: x"',
    'git log --oneline -5',
    'git switch -c feature/1',
    'npm test',
  ]) {
    assert.equal(inspectCommand(command, PROTECTED).dangerous, false, command);
  }
});

test('reescrita de histórico e descarte são bloqueados', () => {
  const dangerous = [
    'git push --force',
    'git push -f origin feature/x',
    'git push --force-with-lease',
    'git reset --hard HEAD~1',
    'git clean -fdx',
    'git checkout -- .',
    'git restore .',
    'git rebase -i HEAD~3',
    'git commit --amend --no-edit',
    'git branch -D feature/x',
    'git filter-branch --tree-filter x',
    'git stash clear',
  ];
  for (const command of dangerous) {
    const risk = inspectCommand(command, PROTECTED);
    assert.equal(risk.dangerous, true, command);
    assert.ok(risk.reason.length > 0);
  }
});

test('push para branch protegida é bloqueado, para feature não', () => {
  assert.equal(inspectCommand('git push origin master', PROTECTED).dangerous, true);
  assert.equal(inspectCommand('git push -u origin homolog', PROTECTED).dangerous, true);
  assert.equal(inspectCommand('git push -u origin feature/2026-12-04-x', PROTECTED).dangerous, false);
  assert.equal(inspectCommand('git push --all', PROTECTED).dangerous, true);
});

test('não confunde opções parecidas com force', () => {
  assert.equal(inspectCommand('git push --follow-tags', PROTECTED).dangerous, false);
  assert.equal(inspectCommand('git commit -m "fix: falso positivo"', PROTECTED).dangerous, false);
});
