import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Checkbox, Empty, Flex, Input, Select } from 'antd';
import clsx from 'clsx';
import { useState } from 'react';
import { ActionDialog } from '../../components/ActionDialog.jsx';
import { Field } from '../../components/Field.jsx';
import {
  freeIconName,
  iconNameOf,
  PROFILE_ICON_NAMES,
  ProfileIcon,
} from '../../components/ProfileIcon.jsx';
import { Tooltip } from '../../components/Tooltip.jsx';
import { useSaveProfiles } from '../../queries/settings.js';
import styles from './GitProfiles.module.css';
import pageStyles from './SettingsPage.module.css';

const FORMAT_OPTIONS = [
  { value: '', label: 'Global config’s format' },
  { value: 'openpgp', label: 'GPG (openpgp)' },
  { value: 'ssh', label: 'SSH' },
  { value: 'x509', label: 'X.509 (S/MIME)' },
];

const FORMAT_LABELS = { openpgp: 'GPG', ssh: 'SSH', x509: 'X.509' };

const EMPTY_PROFILE = {
  name: '',
  userName: '',
  userEmail: '',
  icon: '',
  sign: true,
  signingKey: '',
  signingFormat: '',
};

/** One line on what a profile sets, for the list. */
function summarize({ userName, userEmail, sign, signingFormat, signingKey }) {
  const identity = [userName, userEmail && `<${userEmail}>`].filter(Boolean).join(' ');
  const signing = sign
    ? `Signs commits${signingFormat ? ` with ${FORMAT_LABELS[signingFormat]}` : ''}${signingKey ? '' : ', using the global key'}`
    : 'Does not sign commits';
  return [identity || 'Global identity', signing].join(' · ');
}

/** A row of icons to pick one from, each a toggle button named for screen readers. */
function IconPicker({ value, onChange }) {
  return (
    <div className={styles.iconPicker} role="radiogroup" aria-label="Icon">
      {PROFILE_ICON_NAMES.map((name) => (
        <Button
          key={name}
          role="radio"
          aria-checked={name === value}
          aria-label={name}
          type={name === value ? 'primary' : 'text'}
          className={clsx(styles.iconChoice, name === value && styles.iconChosen)}
          icon={<ProfileIcon icon={name} />}
          onClick={() => onChange(name)}
        />
      ))}
    </div>
  );
}

function ProfileDialog({ profile, takenNames, newIcon, onSave, onClose }) {
  const [draft, setDraft] = useState(() =>
    profile ? { ...profile, icon: iconNameOf(profile) } : { ...EMPTY_PROFILE, icon: newIcon },
  );
  const change = (field) => (value) => setDraft((current) => ({ ...current, [field]: value }));
  const fromInput = (field) => (event) => change(field)(event.target.value);

  const name = draft.name.trim();
  const isTaken = takenNames.includes(name.toLowerCase());

  return (
    <ActionDialog
      title={profile ? `Edit ${profile.name}` : 'New git profile'}
      okText={profile ? 'Save' : 'Add profile'}
      canSubmit={Boolean(name) && !isTaken}
      onSubmit={() => onSave(draft)}
      onClose={onClose}
    >
      <Flex vertical gap={12}>
        <Field
          label="Profile name"
          hint={isTaken ? `There is already a profile called ${name}.` : undefined}
        >
          <Input
            autoFocus
            aria-label="Profile name"
            placeholder="Work"
            status={isTaken ? 'error' : undefined}
            value={draft.name}
            onChange={fromInput('name')}
          />
        </Field>
        <Field label="Icon" hint="Shown on the profile button, so you can tell at a glance.">
          <IconPicker value={draft.icon} onChange={change('icon')} />
        </Field>
        <Field label="Name on commits" hint="user.name. Leave empty to keep the global one.">
          <Input
            aria-label="Name on commits"
            placeholder="Ada Lovelace"
            value={draft.userName}
            onChange={fromInput('userName')}
          />
        </Field>
        <Field label="Email on commits" hint="user.email. Leave empty to keep the global one.">
          <Input
            aria-label="Email on commits"
            placeholder="ada@example.com"
            value={draft.userEmail}
            onChange={fromInput('userEmail')}
          />
        </Field>
        <Checkbox checked={draft.sign} onChange={(event) => change('sign')(event.target.checked)}>
          Sign commits (commit.gpgsign)
        </Checkbox>
        {draft.sign && (
          <>
            <Field label="Signing format" hint="gpg.format">
              <Select
                aria-label="Signing format"
                value={draft.signingFormat}
                options={FORMAT_OPTIONS}
                onChange={change('signingFormat')}
              />
            </Field>
            <Field
              label="Signing key"
              hint="user.signingkey: a GPG key id, or for SSH the path to a public key. Leave empty to keep the global one."
            >
              <Input
                aria-label="Signing key"
                placeholder={
                  draft.signingFormat === 'ssh' ? '~/.ssh/id_ed25519.pub' : 'A1B2C3D4E5F6'
                }
                value={draft.signingKey}
                onChange={fromInput('signingKey')}
              />
            </Field>
          </>
        )}
      </Flex>
    </ActionDialog>
  );
}

/**
 * Git profiles, each a name, an identity and whether to sign, that a repository can be
 * switched to from its toolbar. Editing one rewrites the repositories already on it.
 */
export function GitProfilesSection({ settings }) {
  const { notification, modal } = App.useApp();
  const saveProfiles = useSaveProfiles();
  // `null` is closed, `{}` a new profile, and a profile the one being edited.
  const [editing, setEditing] = useState(null);
  const { profiles } = settings;

  const save = async (next) => {
    try {
      await saveProfiles.mutateAsync(next);
      return true;
    } catch (error) {
      notification.error({ title: 'Could not save the profiles', description: error.message });
      return false;
    }
  };

  // Signing settings only mean something while signing is on, so they go when it is off.
  const saveDraft = (draft) => {
    const profile = draft.sign ? draft : { ...draft, signingKey: '', signingFormat: '' };
    const isNew = !profiles.some(({ id }) => id === profile.id);
    return save(
      isNew
        ? [...profiles, profile]
        : profiles.map((existing) => (existing.id === profile.id ? profile : existing)),
    );
  };

  const confirmDelete = (profile) =>
    modal.confirm({
      title: `Delete ${profile.name}?`,
      content:
        'Repositories on this profile go back to your global git config. Their history is not touched.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: () => save(profiles.filter(({ id }) => id !== profile.id)),
    });

  const editingProfile = editing && 'id' in editing ? editing : null;
  const takenNames = profiles
    .filter(({ id }) => id !== editingProfile?.id)
    .map(({ name }) => name.toLowerCase());

  return (
    <section className={pageStyles.section} aria-labelledby="git-profiles-heading">
      <h2 id="git-profiles-heading" className={pageStyles.sectionTitle}>
        Git profiles
      </h2>
      <div className={pageStyles.setting}>
        <div className={pageStyles.settingText}>
          <div className={pageStyles.settingLabel}>Profiles</div>
          <div className={pageStyles.settingDescription}>
            Identities to switch a repository between from its toolbar, such as a work one that
            signs its commits and a personal one that doesn’t. Switching writes them into the
            repository’s own git config, so they apply in every tool, and switching back to the
            global config takes them out again.
          </div>
        </div>
        <div className={pageStyles.settingControl}>
          <Button icon={<PlusOutlined />} onClick={() => setEditing({})}>
            Add profile
          </Button>
        </div>
      </div>
      {profiles.length === 0 ? (
        <Empty
          className={styles.empty}
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="No profiles yet"
        />
      ) : (
        <ul className={styles.list}>
          {profiles.map((profile) => (
            <li key={profile.id} className={styles.row}>
              <ProfileIcon
                icon={iconNameOf(profile)}
                signed={profile.sign}
                className={styles.icon}
              />
              <div className={styles.text}>
                <div className={styles.name}>{profile.name}</div>
                <div className={styles.detail}>{summarize(profile)}</div>
              </div>
              <Tooltip title="Edit">
                <Button
                  type="text"
                  icon={<EditOutlined />}
                  aria-label={`Edit ${profile.name}`}
                  onClick={() => setEditing(profile)}
                />
              </Tooltip>
              <Tooltip title="Delete">
                <Button
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  aria-label={`Delete ${profile.name}`}
                  onClick={() => confirmDelete(profile)}
                />
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <ProfileDialog
          profile={editingProfile}
          takenNames={takenNames}
          newIcon={freeIconName(profiles)}
          onSave={saveDraft}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
