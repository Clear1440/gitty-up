import {
  BankOutlined,
  BookOutlined,
  BugOutlined,
  CloudOutlined,
  CodeOutlined,
  CoffeeOutlined,
  CrownOutlined,
  ExperimentOutlined,
  FireOutlined,
  GlobalOutlined,
  HeartOutlined,
  HomeOutlined,
  LaptopOutlined,
  RocketOutlined,
  SafetyCertificateFilled,
  ShopOutlined,
  SmileOutlined,
  StarOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  ToolOutlined,
  TrophyOutlined,
  UserOutlined,
} from '@ant-design/icons';
import clsx from 'clsx';
import styles from './ProfileIcon.module.css';

/** The icons a git profile can be told apart by, under the names the server keeps. */
export const PROFILE_ICONS = {
  user: UserOutlined,
  rocket: RocketOutlined,
  home: HomeOutlined,
  laptop: LaptopOutlined,
  code: CodeOutlined,
  bank: BankOutlined,
  shop: ShopOutlined,
  team: TeamOutlined,
  experiment: ExperimentOutlined,
  bug: BugOutlined,
  tool: ToolOutlined,
  book: BookOutlined,
  coffee: CoffeeOutlined,
  heart: HeartOutlined,
  star: StarOutlined,
  crown: CrownOutlined,
  trophy: TrophyOutlined,
  thunderbolt: ThunderboltOutlined,
  fire: FireOutlined,
  smile: SmileOutlined,
  cloud: CloudOutlined,
  global: GlobalOutlined,
};

export const PROFILE_ICON_NAMES = Object.keys(PROFILE_ICONS);

/** The icon a profile shows, or the plain person for one without (or with an unknown one). */
export const iconNameOf = (profile) =>
  PROFILE_ICONS[profile?.icon] ? profile.icon : PROFILE_ICON_NAMES[0];

/** The first icon no other profile shows, so a new one stands apart, or the plain person. */
export function freeIconName(profiles) {
  const taken = new Set(profiles.map(iconNameOf));
  return PROFILE_ICON_NAMES.find((name) => !taken.has(name)) ?? PROFILE_ICON_NAMES[0];
}

/**
 * A profile's icon, with a small green shield on its corner when it signs commits.
 * `icon` is a name from PROFILE_ICONS, or a component such as the global config's.
 */
export function ProfileIcon({ icon, signed = false, className }) {
  const Icon = typeof icon === 'string' ? (PROFILE_ICONS[icon] ?? UserOutlined) : icon;
  return (
    <span className={clsx(styles.profileIcon, className)}>
      <Icon />
      {signed && <SafetyCertificateFilled className={styles.signed} aria-label="Signs commits" />}
    </span>
  );
}
