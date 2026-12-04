import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type RunResult = { ok: boolean; stdout: string; stderr: string; code: number };
export type StatusEntry = { status: string; path: string };

const OPERATION_MARKERS: Record<string, string> = {
  "MERGE_HEAD": "merge em andamento",
  "rebase-merge": "rebase em andamento",
  "rebase-apply": "rebase em andamento",
  "CHERRY_PICK_HEAD": "cherry-pick em andamento",
  "REVERT_HEAD": "revert em andamento",
};

export class Git {
  private readonly pi: ExtensionAPI;
  readonly cwd: string;

  constructor(pi: ExtensionAPI, cwd: string) {
    this.pi = pi;
    this.cwd = cwd;
  }

  private async run(args: string[], timeout = 30_000): Promise<RunResult> {
    const result = await this.pi.exec("git", args, { cwd: this.cwd, timeout });
    return {
      ok: result.code === 0,
      stdout: (result.stdout ?? "").trim(),
      stderr: (result.stderr ?? "").trim(),
      code: result.code,
    };
  }

  async isRepo(): Promise<boolean> {
    const result = await this.run(["rev-parse", "--is-inside-work-tree"]);
    return result.ok && result.stdout === "true";
  }

  async gitDir(): Promise<string | undefined> {
    const result = await this.run(["rev-parse", "--git-dir"]);
    if (!result.ok) return undefined;
    return result.stdout.startsWith("/") || /^[A-Za-z]:/.test(result.stdout)
      ? result.stdout
      : join(this.cwd, result.stdout);
  }

  /** Branch atual, ou undefined em HEAD destacado. */
  async currentBranch(): Promise<string | undefined> {
    const result = await this.run(["symbolic-ref", "-q", "--short", "HEAD"]);
    return result.ok && result.stdout ? result.stdout : undefined;
  }

  async statusEntries(): Promise<StatusEntry[]> {
    const result = await this.run(["status", "--porcelain"]);
    if (!result.ok) return [];
    return result.stdout
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 3)
      .map((line) => {
        const status = line.slice(0, 2);
        const raw = line.slice(3).trim();
        const path = raw.includes(" -> ") ? raw.split(" -> ").pop()!.replace(/^"|"$/g, "") : raw.replace(/^"|"$/g, "");
        return { status, path };
      })
      .filter((entry) => entry.path.length > 0);
  }

  async localBranches(): Promise<string[]> {
    const result = await this.run(["branch", "--format=%(refname:short)"]);
    return result.ok ? result.stdout.split(/\r?\n/).filter(Boolean) : [];
  }

  async remoteBranches(): Promise<string[]> {
    const result = await this.run(["branch", "--remotes", "--format=%(refname:short)"]);
    if (!result.ok) return [];
    return result.stdout
      .split(/\r?\n/)
      .filter((name) => name.startsWith("origin/") && !name.endsWith("/HEAD"))
      .map((name) => name.slice("origin/".length));
  }

  async remoteDefaultBranch(): Promise<string | undefined> {
    const result = await this.run(["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]);
    return result.ok && result.stdout ? result.stdout.replace(/^origin\//, "") : undefined;
  }

  async upstream(): Promise<string | undefined> {
    const result = await this.run(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
    return result.ok && result.stdout ? result.stdout : undefined;
  }

  async stagedPaths(): Promise<string[]> {
    const result = await this.run(["diff", "--cached", "--name-only"]);
    return result.ok ? result.stdout.split(/\r?\n/).filter(Boolean) : [];
  }

  async add(paths: string[]): Promise<RunResult> {
    if (paths.length === 0) return { ok: true, stdout: "", stderr: "", code: 0 };
    return this.run(["add", "--", ...paths]);
  }

  async addAll(): Promise<RunResult> {
    return this.run(["add", "-A"]);
  }

  async commit(subject: string, body?: string): Promise<RunResult> {
    const args = ["commit", "-m", subject];
    if (body && body.trim()) args.push("-m", body);
    return this.run(args, 120_000);
  }

  async push(): Promise<RunResult> {
    return this.run(["push", "-u", "origin", "HEAD"], 180_000);
  }

  async switchCreate(branch: string, base: string): Promise<RunResult> {
    return this.run(["switch", "-c", branch, base]);
  }

  async switchTo(branch: string): Promise<RunResult> {
    return this.run(["switch", branch]);
  }

  async pull(): Promise<RunResult> {
    return this.run(["pull", "--ff-only"], 120_000);
  }

  async deleteLocalBranch(branch: string): Promise<RunResult> {
    return this.run(["branch", "-d", branch]);
  }

  /** Assuntos dos commits de `base..HEAD`, do mais antigo para o mais novo. */
  async commitSubjects(base: string): Promise<string[]> {
    const result = await this.run(["log", "--reverse", "--format=%s", `${base}..HEAD`]);
    return result.ok ? result.stdout.split(/\r?\n/).filter(Boolean) : [];
  }

  async revParse(ref: string): Promise<string | undefined> {
    const result = await this.run(["rev-parse", "--short", ref]);
    return result.ok && result.stdout ? result.stdout : undefined;
  }

  /** Marca operação de histórico em andamento (merge, rebase, cherry-pick, revert). */
  async operationInProgress(): Promise<string | undefined> {
    const dir = await this.gitDir();
    if (!dir) return undefined;
    for (const [marker, label] of Object.entries(OPERATION_MARKERS)) {
      if (existsSync(join(dir, marker))) return label;
    }
    return undefined;
  }
}
