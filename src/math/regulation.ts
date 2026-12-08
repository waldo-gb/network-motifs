// Edge regulation terms (SPEC §1). Regulator concentration x is clamped to ≥ 0.

/** Hill activation xⁿ/(Kⁿ+xⁿ), computed as r/(1+r) with r=(x/K)ⁿ. */
export function hillAct(x: number, K: number, n: number): number {
  const r = Math.pow(x > 0 ? x / K : 0, n);
  return r === Infinity ? 1 : r / (1 + r);
}

/** Hill repression Kⁿ/(Kⁿ+xⁿ) = 1/(1+(x/K)ⁿ). */
export function hillInh(x: number, K: number, n: number): number {
  const r = Math.pow(x > 0 ? x / K : 0, n);
  return 1 / (1 + r);
}

/** Linear activation x/K (unbounded). */
export function linearAct(x: number, K: number): number {
  return x > 0 ? x / K : 0;
}

/** Combine production factors per SPEC §1. acts = activating factors, inhs = Hill-inhibition factors. */
export function combine(logic: 'AND' | 'OR', acts: number[], inhs: number[]): number {
  let pr = 1;
  for (const r of inhs) pr *= r;
  if (acts.length === 0) return pr;
  if (logic === 'AND') {
    let pa = 1;
    for (const a of acts) pa *= a;
    return pa * pr;
  }
  let s = 0;
  for (const a of acts) s += a;
  return (s / acts.length) * pr;
}
