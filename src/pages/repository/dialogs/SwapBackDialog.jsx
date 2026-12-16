import { Flex, Radio, Typography } from 'antd';
import { useState } from 'react';
import { ActionDialog } from '../../../components/ActionDialog.jsx';
import { TextHelper } from '../../../utils/TextHelper.js';
import { HotswapHelper } from '../HotswapHelper.js';
import { useRepositoryContext } from '../RepositoryContext.js';
import { useHotswap } from '../useHotswap.js';

function describeEdits({ files, commits }) {
  const parts = [
    files > 0 && TextHelper.countOf(files, 'changed file'),
    commits > 0 && `${TextHelper.countOf(commits, 'commit')} on no branch`,
  ].filter(Boolean);
  return TextHelper.joinWithAnd(parts);
}

/**
 * Asks what becomes of edits made since a hotswap before swapping back. `edits` counts
 * them, `{ files, commits }`. A preview is for trying things out, so it offers to discard
 * them first. A branch taken over is for working on, so it offers to keep them.
 */
export function SwapBackDialog({ edits, onClose }) {
  const { status } = useRepositoryContext();
  const { swapOut } = useHotswap();
  // Once swapped back there is no hotswap to describe, while the dialog is still closing.
  const [hotswap] = useState(status.hotswap);
  const isPreview = hotswap.mode === 'preview';
  const [onChanges, setOnChanges] = useState(isPreview ? 'discard' : 'carry');
  const { worktreeName } = hotswap.source;

  const carry = {
    value: 'carry',
    label:
      edits.commits > 0
        ? `Carry over to ${worktreeName}, as uncommitted changes`
        : `Carry over to ${worktreeName}`,
  };
  const discard = {
    value: 'discard',
    label: isPreview ? 'Discard' : 'Discard. Commits stay on the branch',
  };

  return (
    <ActionDialog
      title={`Swap back to ${HotswapHelper.parkedName(hotswap)}?`}
      okText={onChanges === 'discard' ? 'Discard and swap back' : 'Carry and swap back'}
      danger={onChanges === 'discard'}
      onSubmit={() => swapOut(onChanges)}
      onClose={onClose}
    >
      <Flex vertical gap={12}>
        <Typography.Text>
          {`You have ${describeEdits(edits)} here since the swap. What should happen to that?`}
        </Typography.Text>
        <Radio.Group
          value={onChanges}
          onChange={(event) => setOnChanges(event.target.value)}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          options={isPreview ? [discard, carry] : [carry, discard]}
        />
      </Flex>
    </ActionDialog>
  );
}
