/**
 * Configuração do pi-git-flow.
 * Lida de `<cwd>/.pi/git-flow.json` apenas em projeto confiável; caso contrário, só defaults.
 */

export type GitFlowConfig = {
  /** Branch de produção. Vazio = detectar de `origin/HEAD`. */
  productionBranch: string;
  devBranch: string;
  homologBranch: string;
  featurePrefix: string;
  /** Base padrão de novas features. Vazio = dev se existir, senão produção. */
  defaultBase: string;
  /** Base padrão do PR. Vazio = branch de origem da feature, senão a base padrão. */
  prBase: string;
  protectedBranches: string[];
  autoCommit: boolean;
  autoCommitBranchPatterns: string[];
  destructiveGuard: boolean;
};

export const DEFAULT_CONFIG: GitFlowConfig = {
  productionBranch: "",
  devBranch: "dev",
  homologBranch: "homolog",
  featurePrefix: "feature/",
  defaultBase: "",
  prBase: "",
  protectedBranches: ["master", "main", "homolog"],
  autoCommit: true,
  autoCommitBranchPatterns: ["feature/*"],
  destructiveGuard: true,
};

const STRINGS: Array<keyof GitFlowConfig> = [
  "productionBranch",
  "devBranch",
  "homologBranch",
  "featurePrefix",
  "defaultBase",
  "prBase",
];

const STRING_LISTS: Array<keyof GitFlowConfig> = ["protectedBranches", "autoCommitBranchPatterns"];

/** Mescla um objeto desconhecido com os defaults, ignorando campos de tipo inválido. */
export function mergeConfig(raw: unknown): { config: GitFlowConfig; warnings: string[] } {
  const config: GitFlowConfig = { ...DEFAULT_CONFIG };
  const warnings: string[] = [];
  if (raw === undefined || raw === null) return { config, warnings };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { config, warnings: [".pi/git-flow.json deve conter um objeto JSON."] };
  }

  const input = raw as Record<string, unknown>;
  for (const key of STRINGS) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value === "string") config[key] = value;
    else warnings.push(`git-flow: campo "${key}" ignorado (esperado string).`);
  }
  for (const key of STRING_LISTS) {
    const value = input[key];
    if (value === undefined) continue;
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      config[key] = value as string[];
    } else {
      warnings.push(`git-flow: campo "${key}" ignorado (esperado array de strings).`);
    }
  }
  for (const key of ["autoCommit", "destructiveGuard"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value === "boolean") config[key] = value;
    else warnings.push(`git-flow: campo "${key}" ignorado (esperado boolean).`);
  }

  return { config, warnings };
}

export function protectedBranchesFor(config: GitFlowConfig, productionBranch: string): string[] {
  return [...new Set([...config.protectedBranches, productionBranch, config.devBranch, config.homologBranch].filter(Boolean))];
}
