import { Button } from 'antd';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** A toast's text with an Undo button, for an action that runs without asking first. */
export function UndoableMessage({ text, onUndo }) {
  return (
    <span>
      {text}
      <Button
        type="link"
        size="small"
        title={`Undo (${isMac ? '⌘Z' : 'Ctrl+Z'})`}
        onClick={onUndo}
        style={{ marginInlineStart: 'var(--space-1)', paddingInline: 'var(--space-1)' }}
      >
        Undo
      </Button>
    </span>
  );
}
