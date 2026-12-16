import { Flex, Input } from 'antd';
import { Fragment, useState } from 'react';
import { ActionDialog } from '../../../components/ActionDialog.jsx';
import { Field, Outcome } from '../../../components/Field.jsx';
import { TextHelper } from '../../../utils/TextHelper.js';
import { useRepositoryContext } from '../RepositoryContext.js';
import { RepositoryTag } from '../RepositoryTag.jsx';
import { StashHelper } from '../StashHelper.js';
import { StatusHelper } from '../StatusHelper.js';

/** Says which of a mono repo's repositories the stash is made in, and where that shows. */
function StashedIn({ repositories }) {
  if (repositories.length === 1) {
    const [{ name }] = repositories;
    return (
      <Outcome>
        Only <RepositoryTag name={name} /> has changes to stash, so this is an ordinary stash
        there. It shows in {name}&apos;s own tab, as this one lists stashes across repositories.
      </Outcome>
    );
  }
  return (
    <Outcome>
      Makes one stash across{' '}
      {repositories.map(({ id, name }) => (
        <Fragment key={id}>
          <RepositoryTag name={name} />{' '}
        </Fragment>
      ))}
      <br />
      Each repository keeps its own git stash, under this message.
    </Outcome>
  );
}

/** Stashes every change, or with `paths` just those files. */
export function StashDialog({ paths, onClose }) {
  const { status, run } = useRepositoryContext();
  const repositories = status.mono ? StashHelper.repositoriesToStash(status.mono, paths) : [];
  // A stash in one repository is listed in its own tab, so that is where to bring it back.
  const ownTab = repositories.length === 1 ? repositories[0].name : undefined;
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
      onSubmit={() =>
        run('stash', { message, paths, repositoryCount: repositories.length, ownTab })
      }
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
          files included, and puts {fileCount === 1 ? 'it' : 'them'} back to the last commit.{' '}
          {ownTab
            ? `Bring the changes back from ${ownTab}'s own tab.`
            : `Bring the changes back from Stashes in the sidebar${paths ? '.' : ', or with Pop.'}`}
        </Outcome>
      </Flex>
    </ActionDialog>
  );
}
