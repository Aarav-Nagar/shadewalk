// The three displayed plans are fixed. Use counts only to compare them, so a
// change in the answer cannot be due to moving the trees or enlarging the budget.
export function compareWalkers(plans, length, counts) {
  if (counts.length !== 3 || !counts.every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const walks = counts.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(walks) || !walks) return null;
  const mean = Object.fromEntries(Object.entries(plans).map(([name, plan]) => {
    const metres = plan.shade.reduce((sum, fraction, i) => sum + fraction * counts[i], 0) * length / walks;
    // Treat plans indistinguishable at the displayed precision as tied.
    return [name, Number(metres.toFixed(1))];
  }));
  const high = Math.max(...Object.values(mean));
  const winners = Object.keys(mean).filter(name => mean[name] === high);
  return { walks, mean, winners };
}
