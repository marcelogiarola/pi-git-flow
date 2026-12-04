import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify, featureBranchName, resolveBase, matchesBranchPattern } from '../src/branch.ts';

test('slugify normaliza acentos, espaços e caixa', () => {
  assert.equal(slugify('Corrigir Acentuação no Herói'), 'corrigir-acentuacao-no-heroi');
  assert.equal(slugify('  --Já existe--  '), 'ja-existe');
  assert.equal(slugify('a'.repeat(80)).length, 60);
});

test('featureBranchName prefixa a data e recusa nome vazio', () => {
  const name = featureBranchName('feature/', 'Login Social', new Date('2026-12-04T12:00:00Z'));
  assert.equal(name, 'feature/2026-12-04-login-social');
  assert.throws(() => featureBranchName('feature/', '   '));
});

test('resolveBase respeita a ordem pedido > configurado > produção', () => {
  const available = ['master', 'dev', 'homolog'];
  assert.equal(resolveBase('homolog', 'dev', 'master', available), 'homolog');
  assert.equal(resolveBase(undefined, 'dev', 'master', available), 'dev');
  assert.equal(resolveBase(undefined, '', 'master', available), 'master');
  assert.equal(resolveBase('inexistente', '', 'master', available), 'master');
  assert.equal(resolveBase(undefined, 'dev', 'master', ['master']), 'master');
});

test('matchesBranchPattern aceita glob simples', () => {
  assert.equal(matchesBranchPattern('feature/2026-12-04-x', ['feature/*']), true);
  assert.equal(matchesBranchPattern('feature/x/y', ['feature/*']), true);
  assert.equal(matchesBranchPattern('dev', ['feature/*']), false);
  assert.equal(matchesBranchPattern('hotfix/1', ['feature/*', 'hotfix/?']), true);
  assert.equal(matchesBranchPattern('hotfix/12', ['hotfix/?']), false);
});
