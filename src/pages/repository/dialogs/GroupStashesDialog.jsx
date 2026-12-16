import { Checkbox, Flex, Input } from 'antd';
import { useState } from 'react';
import { ActionDialog } from '../../../components/ActionDialog.jsx';
import { Field, Outcome } from '../../../components/Field.jsx';
import { RelativeTime } from '../../../components/RelativeTime.jsx';
import { useStashes } from '../../../queries/git.js';
import { useRepositoryContext } from '../RepositoryContext.js';
import { RepositoryTag } from '../RepositoryTag.jsx';
import { StashHelper } from '../StashHelper.js';

const repositoryIdOf = (stash) => stash.repositories[0].id;

/** Ties a mono repo's stash to ones from its other repositories, to act as one from then on. */
export function GroupStashesDialog({ stash, onClose }) {
  const { repository, run } = useRepositoryContext();
  const { data: stashes = [] } = useStashes(repository.id);
  const [chosen, setChosen] = useState([]);
  const [message, setMessage] = useState('');
  const candidates = StashHelper.groupableWith(stash, stashes);

  // A group holds one stash per repository, so picking another swaps it.
  const toggle = (candidate, checked) =>
    setChosen((current) => {
      const others = current.filter((each) => repositoryIdOf(each) !== repositoryIdOf(candidate));
      return checked ? [...others, candidate] : others;
    });

  return (
    <ActionDialog
      title={`Group "${stash.message}"`}
      okText="Group"
      canSubmit={chosen.length > 0}
      onSubmit={() =>
        run('groupStashes', { refs: [stash.ref, ...chosen.map(({ ref }) => ref)], message })
      }
      onClose={onClose}
    >
      <Flex vertical gap={12}>
        <Outcome>
          Grouped stashes show as one here, and are applied, popped and deleted together. Each
          repository keeps its own git stash, and you can ungroup them at any time.
        </Outcome>
        <Field
          label={`Group the stash in ${stash.repository} with`}
          hint="One stash from each repository."
        >
          <Flex vertical gap={4} align="flex-start">
            {candidates.map((candidate) => (
              <Checkbox
                key={candidate.hash}
                checked={chosen.some(({ hash }) => hash === candidate.hash)}
                onChange={(event) => toggle(candidate, event.target.checked)}
              >
                <RepositoryTag name={candidate.repository} /> {candidate.message} ·{' '}
                <RelativeTime date={candidate.date} />
              </Checkbox>
            ))}
          </Flex>
        </Field>
        <Field label="Message (optional)" hint="Left empty, the latest stash's message is used.">
          <Input
            aria-label="Group message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </Field>
      </Flex>
    </ActionDialog>
  );
}
