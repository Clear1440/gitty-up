import { describe, expect, it } from 'vitest';
import { colorOfSlot, mapRepositoryColors } from './monoColors.js';

const repository = (name, slot) => ({ name, slot });

describe('mapRepositoryColors', () => {
  it('gives every repository its own color, however many there are', () => {
    const members = Array.from({ length: 20 }, (_, slot) => repository(`repo-${slot}`, slot));

    const colors = mapRepositoryColors({ members, leftOut: [] });

    expect(new Set(colors.values()).size).toBe(20);
  });

  it('shares the rainbow out evenly by slot', () => {
    const colors = mapRepositoryColors({
      members: [repository('api', 0), repository('web', 2)],
      following: [repository('docs', 3)],
      leftOut: [repository('docs', 3), repository('ops', 1)],
    });

    expect(colors.get('api')).toBe(colorOfSlot(0, 4));
    expect(colors.get('ops')).toBe(colorOfSlot(1, 4));
    expect(colors.get('web')).toBe(colorOfSlot(2, 4));
    expect(colors.get('docs')).toBe(colorOfSlot(3, 4));
  });

  it('has no colors outside a mono repo', () => {
    expect(mapRepositoryColors(undefined).size).toBe(0);
  });
});

describe('colorOfSlot', () => {
  it('starts at blue and goes round the wheel', () => {
    expect(colorOfSlot(0, 4)).toMatch(/ 250\.0\)$/);
    expect(colorOfSlot(1, 4)).toMatch(/ 340\.0\)$/);
    expect(colorOfSlot(2, 4)).toMatch(/ 70\.0\)$/);
  });
});
