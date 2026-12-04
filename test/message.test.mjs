import test from 'node:test';
import assert from 'node:assert/strict';
import { inferType, commonScope, buildCommitMessage, sanitizeSubject } from '../src/message.ts';

test('inferType usa caminhos antes do texto', () => {
  assert.equal(inferType(['docs/designs/a.md', 'README.md']), 'docs');
  assert.equal(inferType(['backend/src/test/java/A.java']), 'test');
  assert.equal(inferType(['docker-compose.dev.yml', 'Dockerfile']), 'chore');
  assert.equal(inferType(['backend/src/main/java/A.java'], 'corrigi o erro de stream'), 'fix');
  assert.equal(inferType(['backend/src/main/java/A.java'], 'implementei o fluxo'), 'feat');
});

test('commonScope só existe quando todos os caminhos compartilham o diretório', () => {
  assert.equal(commonScope(['backend/a.java', 'backend/b.java']), 'backend');
  assert.equal(commonScope(['backend/a.java', 'frontend/b.ts']), undefined);
  assert.equal(commonScope(['README.md']), undefined);
});

test('buildCommitMessage produz Conventional Commit com corpo em pt-BR', () => {
  const { subject, body } = buildCommitMessage({
    paths: ['backend/src/main/java/A.java', 'backend/src/main/java/B.java'],
    lastAssistantText: '## Implementei o fluxo\n\nDetalhes...',
  });
  assert.equal(subject, 'feat(backend): Implementei o fluxo');
  assert.match(body, /^Arquivos alterados \(2\):/);
  assert.match(body, /- backend\/src\/main\/java\/A\.java/);
});

test('buildCommitMessage sem texto do assistente usa fallback', () => {
  const { subject } = buildCommitMessage({ paths: ['frontend/src/x.ts'], lastAssistantText: '' });
  assert.equal(subject, 'feat(frontend): atualiza frontend');
});

test('buildCommitMessage trunca assunto longo e limita a lista de arquivos', () => {
  const longText = 'palavra '.repeat(40).trim();
  const paths = Array.from({ length: 14 }, (_, index) => `docs/file-${index}.md`);
  const { subject, body } = buildCommitMessage({ paths, lastAssistantText: longText });
  assert.ok(subject.length <= 80, `assunto muito longo: ${subject.length}`);
  assert.ok(subject.startsWith('docs: '));
  assert.match(body, /… e mais 4 arquivo\(s\)/);
});

test('sanitizeSubject remove caminhos absolutos e pontuação solta', () => {
  assert.equal(sanitizeSubject('Arquivo criado: C:/Users/User/AppData/Local/Temp/x/marker.txt'), 'Arquivo criado');
  assert.equal(sanitizeSubject('Corrige /home/user/app/config.ts e o parser'), 'Corrige e o parser');
  assert.equal(sanitizeSubject('Ajusta /api/v1/readings para devolver 402'), 'Ajusta /api/v1/readings para devolver 402');
});

test('assunto que sobra só de caminho cai no fallback', () => {
  const { subject } = buildCommitMessage({ paths: ['docs/a.md'], lastAssistantText: 'C:/Users/User/tmp/x.txt' });
  assert.equal(subject, 'docs: atualiza docs');
});
