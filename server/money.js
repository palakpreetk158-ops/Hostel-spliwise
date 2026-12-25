
// Split an expense and calculate settlements.
// All money amounts are stored as integer paise.

export function split(total, type, parts) {
  if (!Number.isInteger(total) || total <= 0) {
    throw new Error('Invalid expense amount');
  }

  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error('At least one member is required');
  }

  const ids = parts.map((p) => p.user_id);

  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new Error('Invalid or duplicate members');
  }

  // Equal split
  if (type === 'equal') {
    const base = Math.floor(total / parts.length);
    const remainder = total % parts.length;

    return parts.map((p, i) => ({
      user_id: p.user_id,
      share: base + (i < remainder ? 1 : 0),
      input: 0,
    }));
  }

  // Exact split: values are already in paise
  if (type === 'exact') {
    const values = parts.map((p) => Number(p.value));

    if (
      values.some((v) => !Number.isInteger(v) || v < 0) ||
      values.reduce((sum, v) => sum + v, 0) !== total
    ) {
      throw new Error('Exact shares must add up to the expense amount');
    }

    return parts.map((p, i) => ({
      user_id: p.user_id,
      share: values[i],
      input: values[i],
    }));
  }

  // Percentage split: values are basis points (100% = 10000)
  if (type === 'percentage') {
    const values = parts.map((p) => Number(p.value));

    if (
      values.some((v) => !Number.isInteger(v) || v < 0) ||
      values.reduce((sum, v) => sum + v, 0) !== 10000
    ) {
      throw new Error('Percentages must add up to 100%');
    }

    const rawShares = values.map((v) => (total * v) / 10000);
    const shares = rawShares.map(Math.floor);

    let remainder = total - shares.reduce((sum, v) => sum + v, 0);

    // Distribute leftover paise fairly
    const order = rawShares
      .map((value, i) => ({ i, fraction: value - Math.floor(value) }))
      .sort((a, b) => b.fraction - a.fraction);

    for (let i = 0; i < remainder; i++) {
      shares[order[i].i]++;
    }

    return parts.map((p, i) => ({
      user_id: p.user_id,
      share: shares[i],
      input: values[i],
    }));
  }

  throw new Error('Invalid split type');
}

// Convert member balances into a simple settlement plan.
// Positive balance = member should receive money.
// Negative balance = member owes money.

export function settle(net) {
  const creditors = [];
  const debtors = [];

  for (const [id, balance] of Object.entries(net)) {
    const amount = Number(balance);

    if (!Number.isInteger(amount)) {
      throw new Error('Balances must be integer paise');
    }

    if (amount > 0) creditors.push({ id, amount });
    if (amount < 0) debtors.push({ id, amount: -amount });
  }

  const result = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].amount, creditors[j].amount);

    result.push({
      from: debtors[i].id,
      to: creditors[j].id,
      amount,
    });

    debtors[i].amount -= amount;
    creditors[j].amount -= amount;

    if (debtors[i].amount === 0) i++;
    if (creditors[j].amount === 0) j++;
  }

  return result;
}
