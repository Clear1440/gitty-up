/**
 * Where the rainbow starts: blue, so a mono repo's first repository keeps the color it had
 * when the colors came from the group shades.
 */
const START_HUE = 250;

/**
 * Lightness and chroma sit mid-way, as the group shades do, so every hue reads on dark
 * and light schemes alike. OKLCH keeps them looking equally bright all round the wheel.
 */
const LIGHTNESS = 0.68;
const CHROMA = 0.16;

/**
 * The color for a repository's slot in a mono repo of `count` slots. The slots share the
 * whole rainbow out evenly, so no two repositories ever look alike, however many there are.
 */
export function colorOfSlot(slot, count) {
  const share = count > 0 ? ((slot ?? 0) % count) / count : 0;
  const hue = (START_HUE + share * 360) % 360;
  return `oklch(${LIGHTNESS} ${CHROMA} ${hue.toFixed(1)})`;
}

/**
 * Each repository's color in a mono repo, by name, as commits and files name their
 * repository. `mono` is a mono status's `mono`, or undefined outside a mono repo.
 */
export function mapRepositoryColors(mono) {
  if (!mono) return new Map();
  // Those following the main line are among those left out too, so they are counted by slot.
  const repositories = [...mono.members, ...(mono.following ?? []), ...mono.leftOut];
  const count = Math.max(0, ...repositories.map(({ slot }) => (slot ?? 0) + 1));
  return new Map(repositories.map(({ name, slot }) => [name, colorOfSlot(slot, count)]));
}
