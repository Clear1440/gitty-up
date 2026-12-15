import { describe, expect, it } from 'vitest';
import { addToDraft, operationMessageOf } from './useCommitDraft.js';

describe('operationMessageOf', () => {
  const merging = { headHash: 'abc', operationMessage: "Merge branch 'topic'" };
  const edit = { headHash: 'abc', original: "Merge branch 'topic'", text: 'Bring in topic' };

  it("starts as git's message", () => {
    expect(operationMessageOf(merging, null)).toBe("Merge branch 'topic'");
  });

  it('keeps what the user made of it, even nothing at all', () => {
    expect(operationMessageOf(merging, edit)).toBe('Bring in topic');
    expect(operationMessageOf(merging, { ...edit, text: '' })).toBe('');
  });

  it('ignores an edit left over from another merge', () => {
    expect(operationMessageOf({ ...merging, headHash: 'def' }, edit)).toBe("Merge branch 'topic'");
    expect(operationMessageOf({ ...merging, operationMessage: 'Other' }, edit)).toBe('Other');
  });
});

describe('addToDraft', () => {
  it('uses the message alone when there is no draft', () => {
    expect(addToDraft('Add login', '')).toBe('Add login');
    expect(addToDraft('Add login', ' \n')).toBe('Add login');
  });

  it('keeps a draft, after the message', () => {
    expect(addToDraft('Add login', 'Fix typo')).toBe('Add login\n\nFix typo');
  });

  it('keeps the draft when the commit had no message', () => {
    expect(addToDraft('', 'Fix typo')).toBe('Fix typo');
  });
});
