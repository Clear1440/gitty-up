import { TimeHelper } from '../utils/TimeHelper.js';
import { useTimeStyle } from '../utils/useTimeStyle.js';

/**
 * A time, as how long ago it was or as the date and time itself, whichever the user
 * chose: see useTimeStyle. Hovering gives it in full either way.
 */
export function RelativeTime({ date, className }) {
  const [style] = useTimeStyle();
  const full = TimeHelper.formatFull(date);
  return (
    <time
      className={className}
      dateTime={date}
      title={style === 'absolute' ? `${full}, ${TimeHelper.formatRelative(date)}` : full}
    >
      {style === 'absolute' ? TimeHelper.formatShort(date) : TimeHelper.formatRelative(date)}
    </time>
  );
}
