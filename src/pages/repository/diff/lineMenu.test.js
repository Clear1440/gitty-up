import { describe, expect, it, vi } from 'vitest';
import { parseDiff } from './diffRows.js';
import { lineMenuItems } from './lineMenu.js';

const DIFF = [
  'diff --git a/a.txt b/a.txt',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,4 +1,4 @@',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '-four',
  '+FOUR',
].join('\n');

const hunks = parseDiff(DIFF);
const lines = hunks.flatMap((hunk) => hunk.lines);
const byText = (text) => lines.find((line) => line.text === text);

function actions() {
  return {
    onApply: vi.fn(),
    onDiscard: vi.fn(),
    onToggle: vi.fn(),
    onClearSelection: vi.fn(),
    copy: vi.fn(),
  };
}

const keysOf = (items) => items.map((item) => item.key ?? item.type);
const itemOf = (items, key) => items.find((item) => item.key === key);

function menuFor(text, options = {}) {
  return lineMenuItems({
    line: byText(text),
    lines,
    selected: new Set(),
    textSelected: '',
    actions: actions(),
    ...options,
  });
}

describe('lineMenuItems', () => {
  it('offers to stage, discard, pick out and copy a changed line', () => {
    expect(keysOf(menuFor('TWO'))).toEqual([
      'apply-line',
      'discard-line',
      'divider',
      'toggle-line',
      'divider',
      'copy-line',
    ]);
  });

  it('acts on just that line', () => {
    const given = actions();
    const items = menuFor('TWO', { actions: given });
    itemOf(items, 'apply-line').onClick();
    expect(given.onApply).toHaveBeenLastCalledWith([byText('TWO').id]);
    itemOf(items, 'discard-line').onClick();
    expect(given.onDiscard).toHaveBeenLastCalledWith([byText('TWO').id]);
    itemOf(items, 'toggle-line').onClick();
    expect(given.onToggle).toHaveBeenCalledWith(byText('TWO').id, false);
  });

  it('copies the line without its + or -', () => {
    const given = actions();
    itemOf(menuFor('TWO', { actions: given }), 'copy-line').onClick();
    expect(given.copy).toHaveBeenCalledWith('TWO', 'the line');
  });

  it('on a staged file, unstages and never discards', () => {
    const given = { ...actions(), onDiscard: undefined };
    const items = menuFor('TWO', { verb: 'Unstage', actions: given });
    expect(itemOf(items, 'apply-line').label).toBe('Unstage this line');
    expect(keysOf(items).some((key) => key.startsWith('discard'))).toBe(false);
  });

  it('on a line that did not change, only copies', () => {
    expect(keysOf(menuFor('one'))).toEqual(['copy-line']);
  });

  it('on a picked line, offers the picked lines first', () => {
    const given = actions();
    const selected = new Set([byText('two').id, byText('FOUR').id]);
    const items = menuFor('FOUR', { selected, actions: given });
    expect(keysOf(items).slice(0, 2)).toEqual(['apply-selected', 'discard-selected']);
    expect(itemOf(items, 'apply-selected').label).toBe('Stage 2 selected lines');
    expect(itemOf(items, 'toggle-line').label).toBe('Deselect this line');
    expect(keysOf(items)).toContain('clear-selection');

    itemOf(items, 'discard-selected').onClick();
    expect(given.onDiscard).toHaveBeenCalledWith([...selected]);
    itemOf(items, 'copy-selected').onClick();
    expect(given.copy).toHaveBeenCalledWith('two\nFOUR', '2 lines');
  });

  it('on a line outside the picked ones, acts on that line alone', () => {
    const selected = new Set([byText('two').id, byText('FOUR').id]);
    const keys = keysOf(menuFor('TWO', { selected }));
    expect(keys[0]).toBe('apply-line');
    expect(keys).not.toContain('apply-selected');
    expect(keys).toContain('clear-selection');
  });

  it('copies highlighted text when there is some', () => {
    const given = actions();
    const items = menuFor('TWO', { textSelected: 'WO', actions: given });
    itemOf(items, 'copy-text').onClick();
    expect(given.copy).toHaveBeenCalledWith('WO', 'the selected text');
  });

  it('turns the changes off while git is busy, but still copies', () => {
    const items = menuFor('TWO', { disabled: true });
    expect(itemOf(items, 'apply-line').disabled).toBe(true);
    expect(itemOf(items, 'discard-line').disabled).toBe(true);
    expect(itemOf(items, 'copy-line').disabled).toBeUndefined();
  });

  it('never offers a whole hunk, which has buttons of its own', () => {
    expect(keysOf(menuFor('TWO')).some((key) => key.includes('hunk'))).toBe(false);
  });

  it('says why the changes are off while whitespace is ignored', () => {
    const items = menuFor('TWO', { blockedReason: 'Whitespace is ignored' });
    expect(itemOf(items, 'apply-line')).toMatchObject({
      disabled: true,
      title: 'Whitespace is ignored',
    });
    expect(itemOf(items, 'toggle-line').disabled).toBe(true);
  });

  it('in a read-only diff, only copies', () => {
    const given = { copy: vi.fn() };
    expect(keysOf(menuFor('TWO', { actions: given }))).toEqual(['copy-line']);
  });
});
