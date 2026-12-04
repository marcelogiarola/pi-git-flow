/**
 * Conventional Commits: type and scope in English, body in pt-BR.
 * Pure module: no pi imports, testable with node --test.
 */

export type CommitMessageInput = {
  paths: string[];
  lastAssistantText?: string;
};

export type CommitMessage = { subject: string; body: string };

const DOCS = /^(docs\/|README|CHANGELOG|AGENTS\.md|openspec\/)/i;
const TESTS = /((^|\/)(test|tests|__tests__)\/)|(\.(test|spec)\.[a-z0-9]+$)|(Test\.java$)/i;
const INFRA =
  /^(docker-compose[\w.-]*\.ya?ml|Dockerfile|\.github\/|package\.json|package-lock\.json|tsconfig[\w.-]*\.json|pom\.xml|\.gitignore|\.gitattributes)$/i;

const TYPES = new Set(["feat", "fix", "docs", "test", "chore", "refactor", "perf", "build", "ci"]);

export function inferType(paths: string[], lastAssistantText = ""): string {
  if (paths.length > 0 && paths.every((path) => DOCS.test(path))) return "docs";
  if (paths.length > 0 && paths.every((path) => TESTS.test(path))) return "test";
  if (paths.length > 0 && paths.every((path) => INFRA.test(path))) return "chore";
  if (/\b(corrig\w*|fix\w*|bug|erro|falha)\b/i.test(lastAssistantText)) return "fix";
  return "feat";
}

export function commonScope(paths: string[]): string | undefined {
  const heads = paths
    .map((path) => path.split("/"))
    .filter((parts) => parts.length > 1)
    .map((parts) => parts[0]);
  if (heads.length === 0 || heads.length !== paths.length) return undefined;
  const [first] = heads;
  return heads.every((head) => head === first) ? first.replace(/^\./, "") || undefined : undefined;
}

function firstMeaningfulLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) =>
        line
          .replace(/^\s*(#+|[-*+]>?|\d+\.)\s*/, "")
          .replace(/[*_`>]/g, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .find((line) => line.length > 0) ?? ""
  );
}

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > limit * 0.5 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function buildCommitMessage({ paths, lastAssistantText = "" }: CommitMessageInput): CommitMessage {
  const sorted = [...new Set(paths)].sort();
  const type = inferType(sorted, lastAssistantText);
  const detectedScope = commonScope(sorted);
  // `docs(docs)` e `test(tests)` são redundantes: o escopo só entra quando acrescenta informação.
  const scope = detectedScope && detectedScope.toLowerCase() !== type ? detectedScope : undefined;
  const summary = firstMeaningfulLine(lastAssistantText);
  const subjectText = truncate(summary || `atualiza ${detectedScope ?? "o projeto"}`, 64);
  const subject = `${TYPES.has(type) ? type : "feat"}${scope ? `(${scope})` : ""}: ${subjectText}`;

  const listed = sorted.slice(0, 10).map((path) => `- ${path}`);
  if (sorted.length > listed.length) listed.push(`- … e mais ${sorted.length - listed.length} arquivo(s)`);
  const body = [`Arquivos alterados (${sorted.length}):`, ...listed].join("\n");

  return { subject, body };
}
