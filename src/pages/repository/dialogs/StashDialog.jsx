import { Flex, Input } from 'antd';
import { Fragment, useState } from 'react';
import { ActionDialog } from '../../../components/ActionDialog.jsx';
import { Field, Outcome } from '../../../components/Field.jsx';
import { TextHelper } from '../../../utils/TextHelper.js';
import { useRepositoryContext } from '../RepositoryContext.js';
import { RepositoryTag } from '../RepositoryTag.jsx';
import { StashHelper } from '../StashHelper.js';
import { StatusHelper } from '../StatusHelper.js';

/** Says which of a mono repo's repositories the stash is made in. */
function StashedIn({ repositories }) {
  const isShared = repositories.length > 1;
  return (
    <Outcome>
      {isShared ? 'Makes one stash across' : 'Makes a stash in'}{' '}
      {repositories.map(({ id, name }) => (
        <Fragment key={id}>
          <RepositoryTag name={name} />{' '}
        </Fragment>
      ))}
      {isShared && (
        <>
          <br />
          Each repository keeps its own git stash, under this message.
        </>
      )}
    </Outcome>
  );
}

/** Stashes every change, or with `paths` just those files. */
export function StashDialog({ paths, onClose }) {
  const { status, run } = useRepositoryContext();
  const repositories = status.mono ? StashHelper.repositoriesToStash(status.mono, paths) : [];
  const fileCount = paths ? paths.length : StatusHelper.countChangedFiles(status);
  const [message, setMessage] = useState('');

  return (
    <ActionDialog
      title={
        paths
          ? `Stash ${paths.length === 1 ? paths[0] : TextHelper.countOf(paths.length, 'file')}`
          : 'Stash changes'
      }
      okText="Stash"
      onSubmit={() => run('stash', { message, paths, repositoryCount: repositories.length })}
      onClose={onClose}
    >
      <Flex vertical gap={12}>
        {repositories.length > 0 && <StashedIn repositories={repositories} />}
        <Field label="Message (optional)" hint="A note to recognize this stash by later.">
          <Input
            autoFocus
            aria-label="Stash message"
            placeholder="What are you setting aside?"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </Field>
        <Outcome>
          Sets aside the changes to <strong>{TextHelper.countOf(fileCount, 'file')}</strong>, new
          files included, and puts {fileCount === 1 ? 'it' : 'them'} back to the last commit.
          Bring the changes back from Stashes in the sidebar{paths ? '.' : ', or with Pop.'}
        </Outcome>
      </Flex>
    </ActionDialog>
  );
}
