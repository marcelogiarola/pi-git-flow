/** Pure helpers for branch names and base resolution. No pi imports, testable with node --test. */

export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function featureBranchName(prefix: string, raw: string, date = new Date()): string {
  const slug = slugify(raw);
  if (!slug) throw new Error("Informe um nome para a tarefa (ex.: /feature login-social).");
  const stamp = date.toISOString().slice(0, 10);
  return `${prefix}${stamp}-${slug}`;
}

/** Resolve the base branch in order of precedence: explicit flag, configured default, production. */
export function resolveBase(
  requested: string | undefined,
  configured: string | undefined,
  productionBranch: string,
  available: string[],
): string | undefined {
  const candidates = [requested, configured, productionBranch].filter(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  for (const candidate of candidates) {
    const name = candidate.trim();
    if (available.includes(name)) return name;
  }
  return undefined;
}

/** Match a branch against simple glob patterns using `*` (any chars) and `?` (one char). */
export function matchesBranchPattern(branch: string, patterns: string[]): boolean {
  return patterns.some((pattern) => {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${escaped}$`).test(branch);
  });
}
