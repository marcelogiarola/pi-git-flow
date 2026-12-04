import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeConfig, DEFAULT_CONFIG, protectedBranchesFor } from '../src/config.ts';

test('mergeConfig sem entrada devolve defaults', () => {
  assert.deepEqual(mergeConfig(undefined).config, DEFAULT_CONFIG);
  assert.deepEqual(mergeConfig(null).config, DEFAULT_CONFIG);
});

test('mergeConfig aceita campos válidos e ignora inválidos com aviso', () => {
  const { config, warnings } = mergeConfig({
    devBranch: 'develop',
    autoCommit: false,
    autoCommitBranchPatterns: ['feature/*', 'fix/*'],
    protectedBranches: 'master',
    productionBranch: 42,
  });
  assert.equal(config.devBranch, 'develop');
  assert.equal(config.autoCommit, false);
  assert.deepEqual(config.autoCommitBranchPatterns, ['feature/*', 'fix/*']);
  assert.deepEqual(config.protectedBranches, DEFAULT_CONFIG.protectedBranches);
  assert.equal(config.productionBranch, DEFAULT_CONFIG.productionBranch);
  assert.equal(warnings.length, 2);
});

test('mergeConfig recusa JSON que não é objeto', () => {
  const { warnings } = mergeConfig(['x']);
  assert.equal(warnings.length, 1);
});

test('protectedBranchesFor inclui produção, dev e homolog', () => {
  const branches = protectedBranchesFor({ ...DEFAULT_CONFIG, devBranch: 'develop', homologBranch: 'staging' }, 'master');
  assert.deepEqual(branches.sort(), ['develop', 'homolog', 'main', 'master', 'staging']);
});
