import {
  FieldTimeOutlined,
  GlobalOutlined,
  HistoryOutlined,
  LoadingOutlined,
  MoreOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { App, Button, Dropdown } from 'antd';
import { useState } from 'react';
import { useMatch, useNavigate } from 'react-router';
import {
  GLOBAL_PROFILE_KEY,
  identityOf,
  MANAGE_PROFILES_KEY,
  profileChoiceItems,
  profileMenuClassName,
} from '../../components/ProfileChoices.jsx';
import { iconNameOf, ProfileIcon } from '../../components/ProfileIcon.jsx';
import { Tooltip } from '../../components/Tooltip.jsx';
import { paths } from '../../paths.js';
import { useRepositoryProfile, useSetRepositoryProfile } from '../../queries/profiles.js';
import { useSettings } from '../../queries/settings.js';
import { useRepositoryContext } from './RepositoryContext.js';
import styles from './MoreMenu.module.css';

const REFLOG_KEY = '\u0000reflog';
const PROFILE_KEY = '\u0000profile';

/** What the next commit will be made as. */
function describeCurrent(current, repository) {
  if (!current) return null;
  if (current.mixed) return `The repositories in ${repository.name} are on different profiles`;
  const identity = identityOf(current);
  return [
    identity ? `Committing as ${identity}` : 'No identity set',
    current.sign ? 'Commits are signed' : 'Commits are not signed',
  ].join('. ');
}

/**
 * The less used things of a repository, in one menu: the reflog, and the git profile its
 * commits are made with. A profile is an identity and whether to sign, written into the
 * repository's own config, so it stays with the repository. The button shows the
 * profile's own icon, so which one is in use is still plain at a glance.
 */
export function MoreMenu() {
  const { repository } = useRepositoryContext();
  const { message, notification } = App.useApp();
  const navigate = useNavigate();
  const onReflog = Boolean(useMatch('/repositories/:repositoryId/reflog'));
  const [menuOpen, setMenuOpen] = useState(false);
  const { data: settings } = useSettings();
  const { data: current } = useRepositoryProfile(repository.id);
  const setProfile = useSetRepositoryProfile(repository.id);
  const profiles = settings?.profiles ?? [];

  const active = profiles.find(({ id }) => id === current?.profileId);
  // A profile deleted while this repository was on it still marks the config until rewritten.
  const profileName = current?.mixed ? 'Mixed profiles' : (active?.name ?? 'Global config');
  const selectedKey = current?.mixed ? null : (current?.profileId ?? GLOBAL_PROFILE_KEY);

  const profileIcon = () => {
    if (setProfile.isPending) return <LoadingOutlined />;
    if (current?.mixed) return <SwapOutlined />;
    const icon = current?.profileId ? iconNameOf(active) : GlobalOutlined;
    return <ProfileIcon icon={icon} signed={Boolean(current?.sign)} />;
  };

  const chooseProfile = async (profileId) => {
    try {
      await setProfile.mutateAsync(profileId);
      const chosen = profiles.find(({ id }) => id === profileId);
      message.success(
        chosen ? `Now committing with ${chosen.name}` : 'Back to the global git config',
      );
    } catch (error) {
      notification.error({ title: 'Could not switch profile', description: error.message });
    }
  };

  const onMenuClick = ({ key }) => {
    setMenuOpen(false);
    if (key === REFLOG_KEY) {
      navigate(onReflog ? paths.history(repository.id) : paths.reflog(repository.id));
    } else if (key === MANAGE_PROFILES_KEY) {
      navigate(paths.settings(), { state: { section: 'profiles' } });
    } else {
      chooseProfile(key === GLOBAL_PROFILE_KEY ? null : key);
    }
  };

  const items = [
    // Across a mono repo the reflog is each repository's own, in its own tab.
    ...(repository.isMono
      ? []
      : [
          {
            key: REFLOG_KEY,
            icon: onReflog ? <HistoryOutlined /> : <FieldTimeOutlined />,
            label: onReflog ? 'Back to the history' : 'Reflog',
            title: onReflog
              ? undefined
              : 'Find commits lost to a reset, rebase, amend or deleted branch',
          },
          { type: 'divider' },
        ]),
    {
      key: PROFILE_KEY,
      icon: profileIcon(),
      label: (
        <span className={styles.profileLabel}>
          Git profile <span className={styles.profileName}>{profileName}</span>
        </span>
      ),
      popupClassName: profileMenuClassName,
      children: profileChoiceItems(profiles, selectedKey),
    },
  ];

  const hint = [
    onReflog ? 'Showing the reflog' : 'Reflog and git profile',
    describeCurrent(current, repository),
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      open={menuOpen}
      onOpenChange={setMenuOpen}
      menu={{
        items,
        onClick: onMenuClick,
        selectable: true,
        selectedKeys: selectedKey ? [selectedKey] : [],
      }}
    >
      {/* Both open below the button, so the hint would cover the menu. */}
      <Tooltip title={hint} open={menuOpen ? false : undefined}>
        <Button
          aria-label={`More: reflog and git profile (${profileName})`}
          type={onReflog ? 'primary' : 'default'}
          icon={profileIcon()}
        >
          <MoreOutlined className={styles.more} />
        </Button>
      </Tooltip>
    </Dropdown>
  );
}
