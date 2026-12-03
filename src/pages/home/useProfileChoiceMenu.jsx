import { UserSwitchOutlined } from '@ant-design/icons';
import { App } from 'antd';
import { useNavigate } from 'react-router';
import {
  GLOBAL_PROFILE_KEY,
  MANAGE_PROFILES_KEY,
  profileChoiceItems,
  profileMenuClassName,
} from '../../components/ProfileChoices.jsx';
import { paths } from '../../paths.js';
import { useRepositoryProfiles, useSetProfileOfMany } from '../../queries/profiles.js';
import { useRepositories } from '../../queries/repositories.js';
import { useSettings } from '../../queries/settings.js';
import { TextHelper } from '../../utils/TextHelper.js';

/**
 * The profile every one of `profiles` is on, as a menu key, or null while any is still
 * being read or they differ.
 */
function sharedProfileKey(profiles) {
  if (profiles.length === 0 || profiles.some((profile) => !profile)) return null;
  const ids = new Set(profiles.map(({ profileId }) => profileId ?? GLOBAL_PROFILE_KEY));
  return ids.size === 1 ? [...ids][0] : null;
}

/**
 * A "Git profile" submenu for the repository list's right-click menu, switching every
 * one of `repositoryIds` at once. Their profiles are read only while `enabled`, to mark
 * the one they share.
 */
export function useProfileChoiceMenu(repositoryIds, { enabled }) {
  const { message, notification } = App.useApp();
  const navigate = useNavigate();
  const { data: settings } = useSettings();
  const { data: repositories = [] } = useRepositories();
  const profileQueries = useRepositoryProfiles(repositoryIds, { enabled });
  const setProfiles = useSetProfileOfMany();
  const profiles = settings?.profiles ?? [];
  const selectedKey = sharedProfileKey(profileQueries.map(({ data }) => data));
  const count = repositoryIds.length;

  const nameOf = (id) => repositories.find((repository) => repository.id === id)?.name ?? id;

  const choose = async (profileId) => {
    try {
      const failures = await setProfiles.mutateAsync({ repositoryIds, profileId });
      if (failures.length > 0) {
        notification.error({
          title: `Could not switch ${TextHelper.countOf(failures.length, 'repository', 'repositories')}`,
          description: failures
            .map(({ repositoryId, error }) => `${nameOf(repositoryId)}: ${error.message}`)
            .join('\n'),
        });
      }
      const switched = count - failures.length;
      if (switched === 0) return;
      const chosen = profiles.find(({ id }) => id === profileId);
      const what =
        count > 1
          ? TextHelper.countOf(switched, 'repository', 'repositories')
          : nameOf(repositoryIds[0]);
      message.success(
        chosen
          ? `${what}: now committing with ${chosen.name}`
          : `${what}: back to the global git config`,
      );
    } catch (error) {
      notification.error({ title: 'Could not switch profile', description: error.message });
    }
  };

  const onChoice = (key) => {
    if (key === MANAGE_PROFILES_KEY) {
      navigate(paths.settings(), { state: { section: 'profiles' } });
    } else {
      choose(key === GLOBAL_PROFILE_KEY ? null : key);
    }
  };

  const children = profileChoiceItems(profiles, selectedKey).map((item) =>
    item.type === 'divider' ? item : { ...item, onClick: () => onChoice(item.key) },
  );

  return {
    item: {
      key: 'profile',
      label: count > 1 ? `Git profile for ${count} repositories` : 'Git profile',
      icon: <UserSwitchOutlined />,
      disabled: setProfiles.isPending,
      popupClassName: profileMenuClassName,
      children,
    },
  };
}
