import { CheckOutlined, GlobalOutlined, SettingOutlined } from '@ant-design/icons';
import { iconNameOf, ProfileIcon } from './ProfileIcon.jsx';
import styles from './ProfileChoices.module.css';

/** Menu keys that can't clash with a profile's id, which is a UUID. */
export const GLOBAL_PROFILE_KEY = '\u0000global';
export const MANAGE_PROFILES_KEY = '\u0000manage';

/** The class a menu of profile choices takes, so long identities are cut short. */
export const profileMenuClassName = styles.menu;

export const identityOf = ({ userName, userEmail }) =>
  [userName, userEmail && `<${userEmail}>`].filter(Boolean).join(' ');

function describeProfile(profile) {
  return [identityOf(profile), profile.sign ? 'Signs commits' : 'Does not sign']
    .filter(Boolean)
    .join(' · ');
}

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

/**
 * Menu items for picking a git profile: the global config first, then each profile, then
 * a way to manage them. `selectedKey` is marked as in use: a profile's id,
 * GLOBAL_PROFILE_KEY, or null when none is, such as for repositories on different ones.
 * The keys are those constants and the profiles' ids.
 */
export function profileChoiceItems(profiles, selectedKey) {
  return [
    {
      key: GLOBAL_PROFILE_KEY,
      icon: <ProfileIcon icon={GlobalOutlined} />,
      label: (
        <ProfileItem
          name="Global config"
          detail="Whatever your global git config says"
          isCurrent={selectedKey === GLOBAL_PROFILE_KEY}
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
    { key: MANAGE_PROFILES_KEY, icon: <SettingOutlined />, label: 'Manage profiles…' },
  ];
}
