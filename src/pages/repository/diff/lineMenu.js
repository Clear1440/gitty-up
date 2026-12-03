import { TextHelper } from '../../../utils/TextHelper.js';

/**
 * The right-click menu for a line of a diff. `line` is the line clicked, `selected` the lines
 * picked out, and `textSelected` whatever text is highlighted in the diff. It acts on
 * lines only: hunks have their own buttons. `actions` holds what can be done: `onApply`
 * stages (or unstages, by `verb`) lines, `onDiscard` throws them away, `onToggle` picks
 * one out, `onClearSelection` drops every pick, and `copy` puts text on the clipboard.
 * Without `onApply` the diff is read-only, and the menu only copies. `blockedReason`
 * turns the changes off and says why, and `disabled` turns them off while git is busy.
 */
export function lineMenuItems({
  line,
  lines,
  selected,
  textSelected,
  verb = 'Stage',
  disabled = false,
  blockedReason = null,
  actions,
}) {
  const { onApply, onDiscard, onToggle, onClearSelection, copy } = actions;
  const isChange = line.kind !== 'context';
  const off = disabled || Boolean(blockedReason);
  const why = blockedReason ? { title: blockedReason } : {};
  const change = (item) => ({ ...item, disabled: off, ...why });

  const inSelection = isChange && selected.has(line.id) && selected.size > 1;
  const picked = inSelection ? [...selected] : [];
  const pickedCount = TextHelper.countOf(picked.length, 'selected line');

  const groups = [];

  if (onApply) {
    const ofSelection = inSelection
      ? [
          change({
            key: 'apply-selected',
            label: `${verb} ${pickedCount}`,
            onClick: () => onApply(picked),
          }),
          onDiscard &&
            change({
              key: 'discard-selected',
              label: `Discard ${pickedCount}`,
              danger: true,
              onClick: () => onDiscard(picked),
            }),
        ]
      : [];
    const ofLine = isChange
      ? [
          change({
            key: 'apply-line',
            label: `${verb} this line`,
            onClick: () => onApply([line.id]),
          }),
          onDiscard &&
            change({
              key: 'discard-line',
              label: 'Discard this line',
              danger: true,
              onClick: () => onDiscard([line.id]),
            }),
        ]
      : [];
    groups.push([...ofSelection, ...ofLine]);

    const picking = [
      isChange &&
        onToggle && {
          key: 'toggle-line',
          label: selected.has(line.id) ? 'Deselect this line' : 'Select this line',
          extra: 'Ctrl+click',
          disabled: Boolean(blockedReason),
          ...why,
          onClick: () => onToggle(line.id, false),
        },
      selected.size > 0 &&
        onClearSelection && {
          key: 'clear-selection',
          label: 'Clear selection',
          onClick: onClearSelection,
        },
    ];
    groups.push(picking);
  }

  const textOf = (ids) => {
    const wanted = new Set(ids);
    return lines
      .filter((each) => wanted.has(each.id))
      .map((each) => each.text)
      .join('\n');
  };
  groups.push([
    textSelected && {
      key: 'copy-text',
      label: 'Copy selected text',
      onClick: () => copy(textSelected, 'the selected text'),
    },
    {
      key: 'copy-line',
      label: 'Copy line',
      onClick: () => copy(line.text, 'the line'),
    },
    inSelection && {
      key: 'copy-selected',
      label: `Copy ${pickedCount}`,
      onClick: () => copy(textOf(picked), TextHelper.countOf(picked.length, 'line')),
    },
  ]);

  return groups
    .map((group) => group.filter(Boolean))
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [{ type: 'divider' }, ...group]));
}
