// 同一条规则在核对与剔药时必须指向同一对行，单行即使有两个身份也不能自己与自己配对。
type Pair = Readonly<{ leftDrug: string; rightDrug: string }>;
type Positions = ReadonlyMap<string, readonly number[]>;

export function indexPairIdentities(rows: readonly (readonly string[])[]): Positions {
  const positions = new Map<string, number[]>();
  rows.forEach((names, i) => {
    for (const name of names) {
      const list = positions.get(name);
      if (!list) positions.set(name, [i]);
      else if (list[0] !== i && list.length === 1) list.push(i);
    }
  });
  return positions;
}

// 保持原来的先左后右顺序。若两个首行相同，先找下一右行，再找下一左行。每个身份至多需要两个不同下标。
export function pairMemberPositions(rule: Pair, positions: Positions): [number, number] | undefined {
  const left = positions.get(rule.leftDrug);
  const right = positions.get(rule.rightDrug);
  if (!left || !right) return undefined;
  if (left[0] !== right[0]) return [left[0], right[0]];
  if (right.length > 1) return [left[0], right[1]];
  if (left.length > 1) return [left[1], right[0]];
  return undefined;
}

export function matchedPairRules<T extends Pair>(rules: readonly T[], rows: readonly (readonly string[])[]): T[] {
  const positions = indexPairIdentities(rows);
  return rules.filter(rule => pairMemberPositions(rule, positions) !== undefined);
}
