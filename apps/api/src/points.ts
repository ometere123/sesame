export function splitPoints(points: readonly string[]) {
  const p = points.map(BigInt) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
  return {
    a: [p[0], p[1]] as const,
    b: [
      [p[2], p[3]],
      [p[4], p[5]]
    ] as const,
    c: [p[6], p[7]] as const
  };
}
