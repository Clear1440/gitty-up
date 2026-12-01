import {
  CheckOutlined,
  DownOutlined,
  GlobalOutlined,
  LoadingOutlined,
  SettingOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { App, Button, Dropdown } from 'antd';
import { useNavigate } from 'react-router';
import { iconNameOf, ProfileIcon } from '../../components/ProfileIcon.jsx';
import { Tooltip } from '../../components/Tooltip.jsx';
import { paths } from '../../paths.js';
import { useRepositoryProfile, useSetRepositoryProfile } from '../../queries/profiles.js';
import { useSettings } from '../../queries/settings.js';
import { useRepositoryContext } from './RepositoryContext.js';
import styles from './ProfileMenu.module.css';

const GLOBAL_KEY = '\u0000global';
const MANAGE_KEY = '\u0000manage';

const identityOf = ({ userName, userEmail }) =>
  [userName, userEmail && `<${userEmail}>`].filter(Boolean).join(' ');

function ProfileItem({ name, detail, isCurrent }) {
  return (
    <div className={styles.item}>
      <div className={styles.itemText}>
        <span className={styles.itemName}>{name}</span>
        {detail && <span className={styles.itemDetail}>{detail}</span>}
      </div>
      {isCurrent && <CheckOutlined className={styles.current} aria-label="In use" />}
    </div>
  );
}

function describeProfile(profile) {
  return [identityOf(profile), profile.sign ? 'Signs commits' : 'Does not sign']
    .filter(Boolean)
    .join(' · ');
}

/** What the button's tooltip says the next commit will be made as. */
function describeCurrent(current, repository) {
  if (!current) return 'Git profile';
  if (current.mixed) return `The repositories in ${repository.name} are on different profiles`;
  const identity = identityOf(current);
  return [
    identity ? `Committing as ${identity}` : 'No identity set',
    current.sign ? 'Commits are signed' : 'Commits are not signed',
  ].join('. ');
}

/**
 * Switches the repository between git profiles, each an identity and whether to sign,
 * written into the repository's own config. The first choice goes back to the global one.
 * The button shows the profile's own icon, so which one is in use is plain at a glance.
 */
export function ProfileMenu() {
  const { repository } = useRepositoryContext();
  const { message, notification } = App.useApp();
  const navigate = useNavigate();
  const { data: settings } = useSettings();
  const { data: current } = useRepositoryProfile(repository.id);
  const setProfile = useSetRepositoryProfile(repository.id);
  const profiles = settings?.profiles ?? [];

  const active = profiles.find(({ id }) => id === current?.profileId);
  // A profile deleted while this repository was on it still marks the config until rewritten.
  const label = current?.mixed ? 'Mixed profiles' : (active?.name ?? 'Global config');
  const selectedKey = current?.mixed ? null : (current?.profileId ?? GLOBAL_KEY);

  const buttonIcon = () => {
    if (setProfile.isPending) return <LoadingOutlined />;
    if (current?.mixed) return <SwapOutlined />;
    const icon = current?.profileId ? iconNameOf(active) : GlobalOutlined;
    return <ProfileIcon icon={icon} signed={Boolean(current?.sign)} />;
  };

  const choose = async (profileId) => {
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
    if (key === MANAGE_KEY) navigate(paths.settings(), { state: { section: 'profiles' } });
    else choose(key === GLOBAL_KEY ? null : key);
  };

  const items = [
    {
      key: GLOBAL_KEY,
      icon: <ProfileIcon icon={GlobalOutlined} />,
      label: (
        <ProfileItem
          name="Global config"
          detail="Whatever your global git config says"
          isCurrent={selectedKey === GLOBAL_KEY}
        />
      ),
    },
    ...profiles.map((profile) => ({
      key: profile.id,
      icon: <ProfileIcon icon={iconNameOf(profile)} signed={profile.sign} />,
      label: (
        <ProfileItem
          name={profile.name}
          detail={describeProfile(profile)}
          isCurrent={selectedKey === profile.id}
        />
      ),
    })),
    { type: 'divider' },
    { key: MANAGE_KEY, icon: <SettingOutlined />, label: 'Manage profiles…' },
  ];

  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      menu={{
        items,
        onClick: onMenuClick,
        selectable: true,
        selectedKeys: selectedKey ? [selectedKey] : [],
        className: styles.menu,
      }}
    >
      <Tooltip title={describeCurrent(current, repository)}>
        <Button aria-label={`Git profile: ${label}`} icon={buttonIcon()}>
          <span className={styles.label}>{label}</span>
          <DownOutlined className={styles.caret} />
        </Button>
      </Tooltip>
    </Dropdown>
  );
}
