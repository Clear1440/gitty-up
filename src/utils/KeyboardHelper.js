/** Reading keyboard and mouse events the same way on every platform. */
export class KeyboardHelper {
  /** Whether Ctrl, or Cmd on a Mac, is held: the key app shortcuts go with. */
  static hasCommandKey(event) {
    return Boolean(event.ctrlKey || event.metaKey);
  }

  /** Ctrl+Enter or Cmd+Enter, which submits even from a field where Enter adds a line. */
  static isSubmitShortcut(event) {
    return event.key === 'Enter' && KeyboardHelper.hasCommandKey(event);
  }

  /** Ctrl+W or Cmd+W, which closes the open tab. */
  static isCloseTabShortcut(event) {
    return (
      event.key.toLowerCase() === 'w' &&
      KeyboardHelper.hasCommandKey(event) &&
      !event.shiftKey &&
      !event.altKey
    );
  }

  /** Ctrl+Shift+T or Cmd+Shift+T, which reopens the last tab closed, as in a browser. */
  static isReopenTabShortcut(event) {
    return (
      event.key.toLowerCase() === 't' &&
      KeyboardHelper.hasCommandKey(event) &&
      Boolean(event.shiftKey) &&
      !event.altKey
    );
  }

  /** Whether a key press is meant for a field being typed in, rather than for the page. */
  static isTyping(event) {
    const target = event.target;
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
  }

  /**
   * Whether a modal dialog is open on screen. Ant Design leaves closed modals in the DOM
   * with `display: none` on `.ant-modal-wrap` unless `destroyOnHidden` is set, so hidden
   * ones must not block global shortcuts.
   */
  static hasOpenModal(root = document) {
    return [...root.querySelectorAll('.ant-modal')].some((modal) => {
      if (modal.style?.display === 'none') return false;
      const wrap = modal.closest?.('.ant-modal-wrap');
      return !wrap || wrap.style?.display !== 'none';
    });
  }

  /**
   * -1 for Arrow Up and 1 for Arrow Down, pressed alone, or 0 for anything else. These
   * step through lists of files and commits.
   */
  static listStep(event) {
    if (event.altKey || event.shiftKey || KeyboardHelper.hasCommandKey(event)) return 0;
    if (event.key === 'ArrowUp') return -1;
    if (event.key === 'ArrowDown') return 1;
    return 0;
  }
}
