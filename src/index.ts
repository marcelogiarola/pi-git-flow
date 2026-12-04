/**
 * pi-git-flow — fluxo git para o pi.
 *
 * - branch por tarefa: `feature/<data>-<slug>` nascida de dev (ou da base pedida)
 * - commit automático em checkpoints (agent_settled) em branches `feature/*`
 * - Conventional Commits: tipo e escopo em inglês, corpo em pt-BR
 * - push e PR apenas sob comando explícito
 * - travas para comandos git destrutivos ou que reescrevem histórico
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DEFAULT_CONFIG, mergeConfig, protectedBranchesFor, type GitFlowConfig } from "./config.ts";
import { featureBranchName, matchesBranchPattern, resolveBase } from "./branch.ts";
import { buildCommitMessage } from "./message.ts";
import { inspectCommand } from "./guard.ts";
import { Git } from "./git.ts";

type SessionState = {
  cwd: string;
  config: GitFlowConfig;
  configPath?: string;
  warnings: string[];
  productionBranch: string;
  /** Arquivos já sujos quando a sessão começou: nunca entram no commit automático. */
  baseline: Set<string>;
  createdFrom?: string;
};

const STATE_KEY = "gitflow-feature";

function tail(text: string, limit = 400): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
}

async function loadConfig(ctx: ExtensionContext): Promise<{ config: GitFlowConfig; warnings: string[]; configPath?: string }> {
  if (!ctx.isProjectTrusted()) return { config: { ...DEFAULT_CONFIG }, warnings: [] };
  const configPath = join(ctx.cwd, ".pi", "git-flow.json");
  let raw: string;
  try {
    raw = await readFile(configPath, "utf8");
  } catch {
    return { config: { ...DEFAULT_CONFIG }, warnings: [] };
  }
  try {
    const merged = mergeConfig(JSON.parse(raw));
    return { ...merged, configPath };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { config: { ...DEFAULT_CONFIG }, warnings: [`git-flow: ${configPath} inválido (${message}); usando defaults.`], configPath };
  }
}

function lastAssistantText(ctx: ExtensionContext): string {
  const entries = ctx.sessionManager.getBranch();
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.type !== "message") continue;
    const message = entry.message as { role?: string; content?: unknown };
    if (message.role !== "assistant") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .filter((part): part is { type: "text"; text: string } => typeof part === "object" && part !== null && (part as { type?: string }).type === "text")
        .map((part) => part.text)
        .join("\n");
    }
    return "";
  }
  return "";
}

function createdFromFromSession(ctx: ExtensionContext): string | undefined {
  let createdFrom: string | undefined;
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "custom" || entry.customType !== STATE_KEY) continue;
    const data = entry.data as { base?: unknown } | undefined;
    if (data && typeof data.base === "string") createdFrom = data.base;
  }
  return createdFrom;
}

async function captureBaseline(git: Git): Promise<Set<string>> {
  if (!(await git.isRepo())) return new Set();
  return new Set((await git.statusEntries()).map((entry) => entry.path));
}

async function refreshStatus(pi: ExtensionAPI, ctx: ExtensionContext, state: SessionState): Promise<void> {
  if (!ctx.hasUI) return;
  const git = new Git(pi, state.cwd);
  if (!(await git.isRepo())) {
    ctx.ui.setStatus("gitflow", undefined);
    return;
  }
  const branch = await git.currentBranch();
  const dirty = (await git.statusEntries()).length;
  const suffix = dirty > 0 ? ` · ${dirty} alterado(s)` : " · limpo";
  ctx.ui.setStatus("gitflow", branch ? `${branch}${suffix}` : "HEAD destacado");
}

async function resolveProduction(git: Git, config: GitFlowConfig): Promise<string> {
  if (config.productionBranch.trim()) return config.productionBranch.trim();
  const detected = await git.remoteDefaultBranch();
  if (detected) return detected;
  // Sem remoto: usa a convenção local (main, senão master) em vez de adivinhar pela branch atual.
  const locals = await git.localBranches();
  if (locals.includes("main")) return "main";
  if (locals.includes("master")) return "master";
  return "master";
}

function availableBranches(locals: string[], remotes: string[]): string[] {
  return [...new Set([...locals, ...remotes])];
}

function defaultBaseFor(config: GitFlowConfig, available: string[]): string {
  if (config.defaultBase.trim()) return config.defaultBase.trim();
  return available.includes(config.devBranch) ? config.devBranch : "";
}

async function autoCommit(pi: ExtensionAPI, ctx: ExtensionContext, state: SessionState): Promise<void> {
  if (!state.config.autoCommit) return;
  const git = new Git(pi, state.cwd);
  if (!(await git.isRepo())) return;

  const branch = await git.currentBranch();
  if (!branch || !matchesBranchPattern(branch, state.config.autoCommitBranchPatterns)) return;

  const operation = await git.operationInProgress();
  if (operation) {
    ctx.ui.notify(`git-flow: commit automático suspenso (${operation}).`, "warning");
    return;
  }

  const entries = await git.statusEntries();
  const candidates = entries.filter((entry) => !state.baseline.has(entry.path));
  if (candidates.length === 0) return;

  const add = await git.add(candidates.map((entry) => entry.path));
  if (!add.ok) {
    ctx.ui.notify(`git-flow: falha ao preparar arquivos: ${tail(add.stderr)}`, "error");
    return;
  }
  const staged = await git.stagedPaths();
  if (staged.length === 0) return;

  const { subject, body } = buildCommitMessage({ paths: staged, lastAssistantText: lastAssistantText(ctx) });
  const result = await git.commit(subject, body);
  if (!result.ok) {
    ctx.ui.notify(`git-flow: commit automático falhou: ${tail(result.stderr || result.stdout)}`, "error");
    return;
  }

  const sha = await git.revParse("HEAD");
  state.baseline = await captureBaseline(git);
  await refreshStatus(pi, ctx, state);
  ctx.ui.notify(`git-flow: ${sha ?? "commit"} · ${subject}`, "info");
}

async function runFeature(pi: ExtensionAPI, args: string, ctx: ExtensionCommandContext, state: SessionState): Promise<void> {
  const fromMatch = args.match(/--from\s+(\S+)/);
  const requested = fromMatch?.[1];
  const name = args.replace(/--from\s+\S+/, "").trim();
  if (!name) {
    ctx.ui.notify("Uso: /feature <nome da tarefa> [--from <base>]", "warning");
    return;
  }

  const git = new Git(pi, state.cwd);
  if (!(await git.isRepo())) {
    ctx.ui.notify("git-flow: o diretório atual não é um repositório git.", "error");
    return;
  }

  const locals = await git.localBranches();
  const remotes = await git.remoteBranches();
  const available = availableBranches(locals, remotes);
  const base = resolveBase(requested, defaultBaseFor(state.config, available), state.productionBranch, available);
  if (!base) {
    ctx.ui.notify(`git-flow: base "${requested ?? state.config.defaultBase ?? state.productionBranch}" não existe. Disponíveis: ${available.join(", ")}`, "error");
    return;
  }

  const branch = featureBranchName(state.config.featurePrefix, name);
  if (available.includes(branch)) {
    ctx.ui.notify(`git-flow: a branch ${branch} já existe.`, "error");
    return;
  }

  const dirty = (await git.statusEntries()).length;
  if (dirty > 0) {
    const proceed = await ctx.ui.confirm(
      "Criar branch com alterações não commitadas",
      `${dirty} arquivo(s) alterado(s) vão acompanhar para a nova branch. Continuar?`,
    );
    if (!proceed) return;
  }

  const startPoint = locals.includes(base) ? base : `origin/${base}`;
  const result = await git.switchCreate(branch, startPoint);
  if (!result.ok) {
    ctx.ui.notify(`git-flow: falha ao criar ${branch}: ${tail(result.stderr || result.stdout)}`, "error");
    return;
  }

  state.createdFrom = base;
  state.baseline = await captureBaseline(git);
  pi.appendEntry(STATE_KEY, { branch, base });
  await refreshStatus(pi, ctx, state);
  ctx.ui.notify(`git-flow: ${branch} criada a partir de ${base}.`, "info");
}

async function runCommit(pi: ExtensionAPI, args: string, ctx: ExtensionCommandContext, state: SessionState): Promise<void> {
  const git = new Git(pi, state.cwd);
  if (!(await git.isRepo())) {
    ctx.ui.notify("git-flow: o diretório atual não é um repositório git.", "error");
    return;
  }

  const operation = await git.operationInProgress();
  if (operation) {
    ctx.ui.notify(`git-flow: resolva o ${operation} antes de commitar.`, "error");
    return;
  }

  const entries = await git.statusEntries();
  if (entries.length === 0) {
    ctx.ui.notify("git-flow: nada para commitar.", "info");
    return;
  }

  const preExisting = entries.filter((entry) => state.baseline.has(entry.path)).map((entry) => entry.path);
  if (preExisting.length > 0) {
    const listed = preExisting.slice(0, 10).map((path) => `- ${path}`).join("\n");
    const proceed = await ctx.ui.confirm(
      "Commit inclui alterações anteriores à sessão",
      `Estes arquivos já estavam alterados quando a sessão começou:\n${listed}\n\nIncluir no commit?`,
    );
    if (!proceed) return;
  }

  const add = await git.addAll();
  if (!add.ok) {
    ctx.ui.notify(`git-flow: falha ao preparar arquivos: ${tail(add.stderr)}`, "error");
    return;
  }
  const staged = await git.stagedPaths();
  if (staged.length === 0) {
    ctx.ui.notify("git-flow: nada preparado para commit.", "info");
    return;
  }

  let subject: string;
  let body: string | undefined;
  if (args.trim()) {
    if (/^[a-z]+(\([^)]+\))?!?: .+/.test(args.trim())) {
      subject = args.trim();
    } else {
      const built = buildCommitMessage({ paths: staged, lastAssistantText: args });
      subject = `${built.subject.split(": ")[0]}: ${args.trim().slice(0, 64)}`;
      body = built.body;
    }
  } else {
    const built = buildCommitMessage({ paths: staged, lastAssistantText: lastAssistantText(ctx) });
    subject = built.subject;
    body = built.body;
  }

  const result = await git.commit(subject, body);
  if (!result.ok) {
    ctx.ui.notify(`git-flow: commit falhou: ${tail(result.stderr || result.stdout)}`, "error");
    return;
  }

  const sha = await git.revParse("HEAD");
  state.baseline = await captureBaseline(git);
  await refreshStatus(pi, ctx, state);
  ctx.ui.notify(`git-flow: ${sha ?? "commit"} · ${subject}`, "info");
}

async function runPush(pi: ExtensionAPI, ctx: ExtensionCommandContext, state: SessionState): Promise<void> {
  const git = new Git(pi, state.cwd);
  if (!(await git.isRepo())) {
    ctx.ui.notify("git-flow: o diretório atual não é um repositório git.", "error");
    return;
  }
  const branch = await git.currentBranch();
  if (!branch) {
    ctx.ui.notify("git-flow: HEAD destacado; faça checkout de uma branch antes.", "error");
    return;
  }

  const protectedList = protectedBranchesFor(state.config, state.productionBranch);
  if (protectedList.includes(branch)) {
    const proceed = await ctx.ui.confirm("Push em branch protegida", `${branch} é protegida (${protectedList.join(", ")}). Enviar mesmo assim?`);
    if (!proceed) return;
  }

  const result = await git.push();
  if (!result.ok) {
    ctx.ui.notify(`git-flow: push falhou: ${tail(result.stderr || result.stdout)}`, "error");
    return;
  }
  ctx.ui.notify(`git-flow: ${branch} enviada para origin${result.stdout ? ` (${tail(result.stdout, 160)})` : ""}.`, "info");
}

type OpenPr = { number: number; url: string; title: string; baseRefName: string };

/**
 * PR aberto da branch. Usa `gh pr list --head`, que aceita o filtro: `gh pr view`
 * não tem a flag `--head` e falharia como "nenhum PR" mesmo com PR aberto.
 */
async function findOpenPr(pi: ExtensionAPI, cwd: string, branch: string): Promise<OpenPr | undefined> {
  const list = await pi.exec(
    "gh",
    ["pr", "list", "--head", branch, "--state", "open", "--limit", "1", "--json", "number,url,title,baseRefName"],
    { cwd, timeout: 60_000 },
  );
  if (list.code !== 0) return undefined;
  try {
    const prs = JSON.parse(list.stdout) as OpenPr[];
    return Array.isArray(prs) && prs.length > 0 ? prs[0] : undefined;
  } catch {
    return undefined;
  }
}

async function runPr(pi: ExtensionAPI, ctx: ExtensionCommandContext, state: SessionState): Promise<void> {
  const git = new Git(pi, state.cwd);
  if (!(await git.isRepo())) {
    ctx.ui.notify("git-flow: o diretório atual não é um repositório git.", "error");
    return;
  }
  const branch = await git.currentBranch();
  if (!branch) {
    ctx.ui.notify("git-flow: HEAD destacado; faça checkout de uma branch antes.", "error");
    return;
  }

  const gh = await pi.exec("gh", ["--version"]);
  if (gh.code !== 0) {
    ctx.ui.notify("git-flow: GitHub CLI (gh) não encontrado no PATH.", "error");
    return;
  }

  const upstream = await git.upstream();
  if (!upstream) {
    ctx.ui.notify(`git-flow: ${branch} não tem upstream; rode /push antes.`, "warning");
    return;
  }

  const locals = await git.localBranches();
  const remotes = await git.remoteBranches();
  const available = availableBranches(locals, remotes);
  const base = resolveBase(state.config.prBase, state.createdFrom ?? defaultBaseFor(state.config, available), state.productionBranch, available);
  if (!base) {
    ctx.ui.notify("git-flow: não consegui determinar a base do PR; configure prBase em .pi/git-flow.json.", "error");
    return;
  }

  // `--fill` deriva o título do nome da branch quando há vários commits; usar o
  // assunto do primeiro commit deixa o título igual ao que o histórico já diz.
  const subjects = await git.commitSubjects(base);
  const title = subjects[0] ?? branch;
  const body = subjects.length > 0 ? subjects.map((subject) => `- ${subject}`).join("\n") : `Branch ${branch}.`;

  const create = await pi.exec("gh", ["pr", "create", "--base", base, "--head", branch, "--title", title, "--body", body], {
    cwd: state.cwd,
    timeout: 120_000,
  });
  if (create.code === 0) {
    ctx.ui.notify(`git-flow: PR criado para ${base}: ${tail(create.stdout, 240)}`, "info");
    return;
  }

  const existing = await findOpenPr(pi, state.cwd, branch);
  if (existing) {
    ctx.ui.notify(`git-flow: PR já existe: ${existing.url}`, "warning");
    return;
  }
  ctx.ui.notify(`git-flow: falha ao abrir PR: ${tail(create.stderr || create.stdout)}`, "error");
}

async function runMerge(pi: ExtensionAPI, args: string, ctx: ExtensionCommandContext, state: SessionState): Promise<void> {
  const git = new Git(pi, state.cwd);
  if (!(await git.isRepo())) {
    ctx.ui.notify("git-flow: o diretório atual não é um repositório git.", "error");
    return;
  }
  const branch = await git.currentBranch();
  if (!branch) {
    ctx.ui.notify("git-flow: HEAD destacado; faça checkout da branch da tarefa antes.", "error");
    return;
  }

  const protectedList = protectedBranchesFor(state.config, state.productionBranch);
  if (protectedList.includes(branch)) {
    ctx.ui.notify(`git-flow: ${branch} é protegida; abra o PR a partir de uma branch de feature.`, "error");
    return;
  }

  const gh = await pi.exec("gh", ["--version"]);
  if (gh.code !== 0) {
    ctx.ui.notify("git-flow: GitHub CLI (gh) não encontrado no PATH.", "error");
    return;
  }
  if (!(await git.upstream())) {
    ctx.ui.notify(`git-flow: ${branch} não tem upstream; rode /push antes.`, "warning");
    return;
  }

  const pr = await findOpenPr(pi, state.cwd, branch);
  if (!pr) {
    ctx.ui.notify(`git-flow: nenhum PR aberto para ${branch}; rode /pr antes.`, "warning");
    return;
  }

  const strategy = /--merge\b/.test(args) ? "merge" : /--rebase\b/.test(args) ? "rebase" : "squash";
  const useAdmin = /--admin\b/.test(args);
  const sensitive = pr.baseRefName === state.productionBranch || pr.baseRefName === state.config.homologBranch;

  const proceed = await ctx.ui.confirm(
    sensitive ? "Merge sensível" : "Merge do PR",
    `PR #${pr.number} → ${pr.baseRefName} (${strategy}${useAdmin ? ", --admin" : ""})\n\n${pr.title}`,
  );
  if (!proceed) return;

  const mergeArgs = ["pr", "merge", String(pr.number), `--${strategy}`, "--delete-branch"];
  if (useAdmin) mergeArgs.push("--admin");
  const result = await pi.exec("gh", mergeArgs, { cwd: state.cwd, timeout: 180_000 });
  if (result.code !== 0) {
    ctx.ui.notify(`git-flow: merge falhou: ${tail(result.stderr || result.stdout)}`, "error");
    return;
  }

  const switched = await git.switchTo(pr.baseRefName);
  const pulled = switched.ok ? await git.pull() : switched;
  if (switched.ok) await git.deleteLocalBranch(branch);
  state.baseline = await captureBaseline(git);
  await refreshStatus(pi, ctx, state);

  const base = switched.ok ? pr.baseRefName : branch;
  const sync = switched.ok ? (pulled.ok ? "sincronizada" : `pull falhou: ${tail(pulled.stderr || pulled.stdout, 160)}`) : "troca de branch falhou";
  ctx.ui.notify(`git-flow: PR #${pr.number} mergeado (${strategy}). Agora em ${base} (${sync}).`, "info");
}

async function runStatus(pi: ExtensionAPI, ctx: ExtensionCommandContext, state: SessionState): Promise<void> {
  const git = new Git(pi, state.cwd);
  const lines: string[] = [];
  if (!(await git.isRepo())) {
    ctx.ui.notify("git-flow: o diretório atual não é um repositório git.", "error");
    return;
  }
  const branch = await git.currentBranch();
  const entries = await git.statusEntries();
  const pending = entries.filter((entry) => !state.baseline.has(entry.path)).length;
  const previous = entries.length - pending;

  lines.push(`branch: ${branch ?? "(HEAD destacado)"}${state.createdFrom ? ` (base: ${state.createdFrom})` : ""}`);
  lines.push(`produção: ${state.productionBranch} · dev: ${state.config.devBranch} · homolog: ${state.config.homologBranch}`);
  lines.push(`commit automático: ${state.config.autoCommit ? `sim (${state.config.autoCommitBranchPatterns.join(", ")})` : "não"}`);
  lines.push(`checkpoint: ${pending} arquivo(s) novo(s) · ${previous} pré-existente(s) fora do automático`);
  lines.push(`config: ${state.configPath ?? "(defaults)"}`);
  for (const warning of state.warnings) lines.push(`aviso: ${warning}`);
  ctx.ui.notify(lines.join("\n"), state.warnings.length > 0 ? "warning" : "info");
}

export default function (pi: ExtensionAPI) {
  let state: SessionState = {
    cwd: process.cwd(),
    config: { ...DEFAULT_CONFIG },
    warnings: [],
    productionBranch: "master",
    baseline: new Set(),
  };

  async function bootstrap(ctx: ExtensionContext): Promise<void> {
    const loaded = await loadConfig(ctx);
    const git = new Git(pi, ctx.cwd);
    const production = await resolveProduction(git, loaded.config);
    state = {
      cwd: ctx.cwd,
      config: loaded.config,
      configPath: loaded.configPath,
      warnings: loaded.warnings,
      productionBranch: production,
      baseline: await captureBaseline(git),
      createdFrom: createdFromFromSession(ctx),
    };
    for (const warning of state.warnings) ctx.ui.notify(warning, "warning");
    await refreshStatus(pi, ctx, state);
  }

  pi.on("session_start", async (_event, ctx) => {
    await bootstrap(ctx);
  });

  pi.on("session_tree", async (_event, ctx) => {
    state.createdFrom = createdFromFromSession(ctx);
    await refreshStatus(pi, ctx, state);
  });

  pi.on("agent_settled", async (event, ctx) => {
    if (event.aborted) {
      await refreshStatus(pi, ctx, state);
      return;
    }
    await autoCommit(pi, ctx, state);
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!state.config.destructiveGuard) return;
    if (event.toolName !== "bash" && event.toolName !== "powershell") return;
    const command = (event.input as Record<string, unknown>).command;
    if (typeof command !== "string") return;

    const risk = inspectCommand(command, protectedBranchesFor(state.config, state.productionBranch));
    if (!risk.dangerous) return;

    if (!ctx.hasUI) {
      return { block: true, reason: `git-flow bloqueou (sem UI para confirmar): ${risk.reason}` };
    }
    const ok = await ctx.ui.confirm("Operação git destrutiva", `${risk.reason}.\n\n${command}`);
    if (!ok) return { block: true, reason: "Cancelado pelo usuário (git-flow)" };
  });

  pi.registerCommand("feature", {
    description: "Cria feature/<data>-<slug> a partir de dev (ou --from <base>)",
    handler: async (args, ctx) => runFeature(pi, args, ctx, state),
  });

  pi.registerCommand("commit", {
    description: "Prepara tudo e commita (Conventional Commits; mensagem opcional)",
    handler: async (args, ctx) => runCommit(pi, args, ctx, state),
  });

  pi.registerCommand("push", {
    description: "Envia a branch atual para origin (com trava em branch protegida)",
    handler: async (_args, ctx) => runPush(pi, ctx, state),
  });

  pi.registerCommand("pr", {
    description: "Abre PR no GitHub com gh (base: origem da feature ou prBase)",
    handler: async (_args, ctx) => runPr(pi, ctx, state),
  });

  pi.registerCommand("merge", {
    description: "Mergeia o PR da branch atual (squash por padrão; aceita --merge, --rebase, --admin)",
    handler: async (args, ctx) => runMerge(pi, args, ctx, state),
  });

  pi.registerCommand("gitflow", {
    description: "Mostra branch, base, configuração e o que está pendente para o checkpoint",
    handler: async (_args, ctx) => runStatus(pi, ctx, state),
  });
}
