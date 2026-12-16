import { Flex, Radio, Typography } from 'antd';
import { useState } from 'react';
import { ActionDialog } from '../../../components/ActionDialog.jsx';
import { HotswapHelper } from '../HotswapHelper.js';

/**
 * Asks whose .env files to run a worktree's code with, where the two differ. `files` are
 * those, as `{ path, isMissing }`, and `okText` says what goes on from here.
 * `onChoose('mine' | 'theirs')` resolves true once that is under way.
 */
export function HotswapEnvDialog({ name, files, okText, onChoose, onClose }) {
  const [choice, setChoice] = useState('mine');
  const { title, question, mine, theirs } = HotswapHelper.describeEnvChoice(name, files);

  return (
    <ActionDialog title={title} okText={okText} onSubmit={() => onChoose(choice)} onClose={onClose}>
      <Flex vertical gap={12}>
        <Typography.Text>{question}</Typography.Text>
        {files.length > 1 && (
          <ul style={{ margin: 0, paddingInlineStart: 20, maxHeight: 200, overflowY: 'auto' }}>
            {files.map((file) => (
              <li key={file.path}>
                <Typography.Text code>{file.path}</Typography.Text>
                {file.isMissing && <Typography.Text type="secondary"> not in this folder</Typography.Text>}
              </li>
            ))}
          </ul>
        )}
        <Radio.Group
          value={choice}
          onChange={(event) => setChoice(event.target.value)}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          options={[
            { value: 'mine', label: mine },
            { value: 'theirs', label: theirs },
          ]}
        />
      </Flex>
    </ActionDialog>
  );
}
