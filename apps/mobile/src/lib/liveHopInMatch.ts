export function normalizeWorkoutTitle(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function titlesMatch(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const normalizedLeft = normalizeWorkoutTitle(left);
  const normalizedRight = normalizeWorkoutTitle(right);
  return Boolean(normalizedLeft && normalizedLeft === normalizedRight);
}
