/**
 * Integração da fiação: carrega a extensão com um pi falso, executa git de verdade
 * em um repositório temporário e exercita comandos, checkpoint e travas.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const extension = (await import('../src/index.ts')).default;

function fakePi() {
  const handlers = new Map();
  const commands = new Map();
  const entries = [];
  const notifications = [];
  return {
    notifications,
    entries,
    handlers,
    commands,
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(handler);
    },
    registerCommand(name, definition) {
      commands.set(name, definition);
    },
    registerTool() {},
    registerShortcut() {},
    appendEntry(customType, data) {
      entries.push({ type: 'custom', customType, data });
    },
    async exec(command, args = [], options = {}) {
      try {
        const { stdout, stderr } = await run(command, args, { cwd: options.cwd, timeout: options.timeout });
        return { stdout, stderr, code: 0, killed: false, truncated: false };
      } catch (error) {
        return {
          stdout: error.stdout ?? '',
          stderr: error.stderr ?? String(error),
          code: typeof error.code === 'number' ? error.code : 1,
          killed: false,
          truncated: false,
        };
      }
    },
  };
}

function fakeCtx(cwd, options = {}) {
  const notes = [];
  const answers = [...(options.answers ?? [])];
  return {
    cwd,
    hasUI: true,
    mode: 'tui',
    notes,
    isProjectTrusted: () => options.trusted ?? true,
    ui: {
      notify: (message, kind = 'info') => notes.push({ message, kind }),
      setStatus: () => {},
      confirm: async () => (answers.length > 0 ? answers.shift() : true),
      select: async () => undefined,
    },
    sessionManager: {
      getBranch: () => options.branchEntries ?? [],
    },
  };
}

async function git(cwd, ...args) {
  const { stdout } = await run('git', args, { cwd });
  return stdout.trim();
}

async function makeRepo() {
  const cwd = await mkdtemp(join(tmpdir(), 'pi-git-flow-'));
  await git(cwd, 'init', '-q', '-b', 'dev');
  await git(cwd, 'config', 'user.email', 'test@example.com');
  await git(cwd, 'config', 'user.name', 'Test');
  await writeFile(join(cwd, 'README.md'), '# repo\n');
  await git(cwd, 'add', '-A');
  await git(cwd, 'commit', '-q', '-m', 'chore: inicial');
  return cwd;
}

async function bootstrap(pi, ctx) {
  for (const handler of pi.handlers.get('session_start') ?? []) await handler({ reason: 'startup' }, ctx);
}


function ghScript(pi, prs) {
  const calls = [];
  const original = pi.exec;
  pi.exec = async (command, args = [], options = {}) => {
    calls.push([command, ...args].join(' '));
    if (command !== 'gh') return original(command, args, options);
    if (args[0] === 'pr' && args[1] === 'list') return { stdout: JSON.stringify(prs), stderr: '', code: 0, killed: false, truncated: false };
    if (args[0] === 'pr' && args[1] === 'merge') return { stdout: 'merged', stderr: '', code: 0, killed: false, truncated: false };
    if (args[0] === 'pr' && args[1] === 'create') return { stdout: 'https://github.com/x/y/pull/9', stderr: '', code: 0, killed: false, truncated: false };
    return { stdout: '', stderr: '', code: 0, killed: false, truncated: false };
  };
  return calls;
}

async function featureWithCommit() {
  const cwd = await makeRepo();
  await git(cwd, 'switch', '-q', '-c', 'feature/2026-12-04-teste');
  await writeFile(join(cwd, 'novo.txt'), 'conteudo\n');
  await git(cwd, 'add', '-A');
  await git(cwd, 'commit', '-q', '-m', 'chore: commit da feature');
  // upstream de verdade: um repositório bare como origin, para `@{u}` resolver
  const bare = await mkdtemp(join(tmpdir(), 'pi-git-flow-origin-'));
  await run('git', ['init', '--bare', '-q', bare]);
  await git(cwd, 'remote', 'add', 'origin', bare);
  await git(cwd, 'push', '-q', '-u', 'origin', 'HEAD');
  return cwd;
}

test('registra os cinco comandos e a trava', async () => {
  const pi = fakePi();
  extension(pi);
  assert.deepEqual([...pi.commands.keys()].sort(), ['commit', 'feature', 'gitflow', 'merge', 'pr', 'push']);
  assert.equal(pi.handlers.get('agent_settled')?.length, 1);
  assert.equal(pi.handlers.get('tool_call')?.length, 1);
});

test('/gitflow relata branch e configuração', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);
  await pi.commands.get('gitflow').handler('', ctx);
  const text = ctx.notes.map((note) => note.message).join('\n');
  assert.match(text, /branch: dev/);
  assert.match(text, /commit automático: sim/);
  assert.match(text, /produção: master/);
});

test('/feature cria branch a partir de dev e registra a origem', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);

  await pi.commands.get('feature').handler('Corrigir Login Social', ctx);
  const branch = await git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
  assert.match(branch, /^feature\/\d{4}-\d{2}-\d{2}-corrigir-login-social$/);
  const entry = pi.entries.find((item) => item.customType === 'gitflow-feature');
  assert.equal(entry?.data.base, 'dev');
});

test('checkpoint commita apenas o que a sessão criou e usa Conventional Commits', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);

  // Arquivo já sujo antes da sessão: não pode entrar no commit automático.
  await writeFile(join(cwd, 'pre-existente.txt'), 'antes\n');
  await writeFile(join(cwd, 'README.md'), '# repo alterado antes\n');

  const assistant = {
    type: 'message',
    message: { role: 'assistant', content: [{ type: 'text', text: 'Implementei o checkpoint automático' }] },
  };
  const ctx = fakeCtx(cwd, { branchEntries: [assistant] });
  await bootstrap(pi, ctx);
  await pi.commands.get('feature').handler('checkpoint', ctx);

  await writeFile(join(cwd, 'feature.txt'), 'novo\n');
  const settled = pi.handlers.get('agent_settled')[0];
  await settled({ aborted: false }, ctx);

  const subject = await git(cwd, 'log', '-1', '--format=%s');
  const body = await git(cwd, 'log', '-1', '--format=%b');
  assert.match(subject, /^feat\(\): Implementei o checkpoint automático$|^feat: Implementei o checkpoint automático$/);
  assert.match(body, /feature\.txt/);
  assert.doesNotMatch(body, /pre-existente\.txt/);

  const status = await git(cwd, 'status', '--porcelain');
  assert.match(status, /pre-existente\.txt/);
  assert.match(status, /README\.md/);
});

test('checkpoint não commita fora do padrão de branch', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);

  await writeFile(join(cwd, 'nao-commitado.txt'), 'x\n');
  await pi.handlers.get('agent_settled')[0]({ aborted: false }, ctx);

  assert.equal(await git(cwd, 'status', '--porcelain'), '?? nao-commitado.txt');
});

test('/commit manual inclui alterações anteriores após confirmação', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  await writeFile(join(cwd, 'antigo.txt'), 'antes\n');
  const ctx = fakeCtx(cwd, { answers: [true] });
  await bootstrap(pi, ctx);
  await pi.commands.get('feature').handler('manual', ctx);

  await writeFile(join(cwd, 'antigo.txt'), 'depois\n');
  await pi.commands.get('commit').handler('', ctx);

  const files = await git(cwd, 'log', '-1', '--name-only', '--format=');
  assert.match(files, /antigo\.txt/);
  assert.equal(await git(cwd, 'status', '--porcelain'), '');
});

test('trava bloqueia force-push quando o usuário recusa', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd, { answers: [false] });
  await bootstrap(pi, ctx);

  const guard = pi.handlers.get('tool_call')[0];
  const blocked = await guard({ toolName: 'bash', input: { command: 'git push --force' } }, ctx);
  assert.equal(blocked?.block, true);

  const allowed = await guard({ toolName: 'bash', input: { command: 'git status' } }, ctx);
  assert.equal(allowed, undefined);
});

test('trava falha fechado sem UI', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);
  ctx.hasUI = false;

  const blocked = await pi.handlers.get('tool_call')[0]({ toolName: 'bash', input: { command: 'git reset --hard' } }, ctx);
  assert.equal(blocked?.block, true);
});

test('/commit sem alterações avisa e não cria commit', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);
  const before = await git(cwd, 'rev-list', '--count', 'HEAD');

  await pi.commands.get('commit').handler('', ctx);

  assert.equal(await git(cwd, 'rev-list', '--count', 'HEAD'), before);
  assert.ok(ctx.notes.some((note) => /nada para commitar/.test(note.message)));
});

test('/merge recusa branch protegida', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);
  await pi.commands.get('merge').handler('', ctx);
  assert.ok(ctx.notes.some((note) => /protegida/.test(note.message)));
});

test('/merge exige upstream', async () => {
  const cwd = await makeRepo();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);
  await pi.commands.get('feature').handler('merge sem push', ctx);
  await pi.commands.get('merge').handler('', ctx);
  assert.ok(ctx.notes.some((note) => /não tem upstream/.test(note.message)));
});

test('/merge encontra o PR e faz squash, volta para a base e apaga a branch', async () => {
  const cwd = await featureWithCommit();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);

  const calls = ghScript(pi, [{ number: 7, url: 'https://github.com/x/y/pull/7', title: 'T', baseRefName: 'dev' }]);
  await pi.commands.get('merge').handler('', ctx);

  assert.ok(calls.some((call) => call === 'gh pr list --head feature/2026-12-04-teste --state open --limit 1 --json number,url,title,baseRefName'));
  assert.ok(calls.some((call) => call === 'gh pr merge 7 --squash --delete-branch'));
  assert.equal(await git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), 'dev');
  assert.ok(ctx.notes.some((note) => /PR #7 mergeado/.test(note.message)));
  const branches = await git(cwd, 'branch', '--format=%(refname:short)');
  assert.equal(branches.includes('feature/2026-12-04-teste'), false);
});

test('/merge avisa quando não existe PR aberto', async () => {
  const cwd = await featureWithCommit();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);

  ghScript(pi, []);
  await pi.commands.get('merge').handler('', ctx);
  assert.ok(ctx.notes.some((note) => /nenhum PR aberto/.test(note.message)));
});

test('/pr usa o assunto do commit como título', async () => {
  const cwd = await featureWithCommit();
  const pi = fakePi();
  extension(pi);
  const ctx = fakeCtx(cwd);
  await bootstrap(pi, ctx);

  const calls = ghScript(pi, []);
  await pi.commands.get('pr').handler('', ctx);
  const create = calls.find((call) => call.startsWith('gh pr create'));
  assert.ok(create, 'pr create foi chamado');
  assert.match(create, /--title chore: commit da feature/);
});
