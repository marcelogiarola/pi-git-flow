/**
 * Classificação de comandos destrutivos ou que reescrevem histórico.
 * Pure module: no pi imports, testable with node --test.
 */

export type CommandRisk = { dangerous: boolean; reason: string };

const SAFE: CommandRisk = { dangerous: false, reason: "" };

type Rule = { pattern: RegExp; reason: string };

const RULES: Rule[] = [
  { pattern: /\bgit\b[^|;&\n]*\bpush\b[^|;&\n]*(--force\b|--force-with-lease|(?<![\w-])-f(?=[\s]|$))/, reason: "force-push reescreve o histórico da remote" },
  { pattern: /\bgit\b[^|;&\n]*\breset\b[^|;&\n]*--hard\b/, reason: "reset --hard descarta alterações locais" },
  { pattern: /\bgit\b[^|;&\n]*\bclean\b[^|;&\n]*(?<![\w-])-[a-z]*f[a-z]*/, reason: "clean -f apaga arquivos não rastreados" },
  { pattern: /\bgit\b[^|;&\n]*\b(checkout|restore)\b[^|;&\n]*(\s--\s|\s)(\.|\*)(\s|$)/, reason: "descarta alterações locais no working tree" },
  { pattern: /\bgit\b[^|;&\n]*\brebase\b/, reason: "rebase reescreve commits" },
  { pattern: /\bgit\b[^|;&\n]*\bcommit\b[^|;&\n]*--amend\b/, reason: "amend reescreve o último commit" },
  { pattern: /\bgit\b[^|;&\n]*\bbranch\b[^|;&\n]*(?<![\w-])-D(?=[\s]|$)/, reason: "branch -D apaga branch sem verificar merge" },
  { pattern: /\bgit\b[^|;&\n]*\bfilter-(branch|repo)\b/, reason: "filter-branch/filter-repo reescreve todo o histórico" },
  { pattern: /\bgit\b[^|;&\n]*\bstash\b[^|;&\n]*\b(drop|clear)\b/, reason: "descarta entradas do stash" },
  { pattern: /\bgit\b[^|;&\n]*\bupdate-ref\b[^|;&\n]*(?<![\w-])-d(?=[\s]|$)/, reason: "update-ref -d apaga referências" },
];

export function inspectCommand(command: string, protectedBranches: string[] = []): CommandRisk {
  const text = command.replace(/\s+/g, " ").trim();
  if (!text.toLowerCase().includes("git")) return SAFE;

  for (const rule of RULES) {
    if (rule.pattern.test(text)) return { dangerous: true, reason: rule.reason };
  }

  const pushToProtected = new RegExp(
    `\\bgit\\b[^|;&\\n]*\\bpush\\b[^|;&\\n]*\\b(${protectedBranches.map(escape).join("|")})\\b`,
    "i",
  );
  if (protectedBranches.length > 0 && pushToProtected.test(text)) {
    return { dangerous: true, reason: "push direto para uma branch protegida" };
  }

  if (/\bgit\b[^|;&\n]*\bpush\b[^|;&\n]*--all\b/.test(text)) {
    return { dangerous: true, reason: "push --all envia todas as branches" };
  }

  return SAFE;
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
