import { describe, expect, it } from 'vitest';
import { zshScript } from './runScript.js';

describe('zshScript', () => {
  it("loads the user's .zshrc before stopping at failures, then runs the lines", () => {
    const lines = zshScript(['nvm use', 'npm test']).trimEnd().split('\n');
    const sourced = lines.findIndex((line) => line.includes('source'));
    const errexit = lines.indexOf('setopt errexit');

    expect(lines.join('\n')).toContain('${ZDOTDIR:-$HOME}/.zshrc');
    expect(sourced).toBeGreaterThan(-1);
    expect(errexit).toBeGreaterThan(sourced);
    expect(lines.slice(errexit + 1)).toEqual(['nvm use', 'npm test']);
  });
});
