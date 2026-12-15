import {
  CalendarOutlined,
  CloseOutlined,
  DownOutlined,
  LoadingOutlined,
  SearchOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { Button, DatePicker, Input } from 'antd';
import { useEffect, useRef } from 'react';
import { Tooltip } from '../../../components/Tooltip.jsx';
import styles from './CommitSearch.module.css';

/**
 * The history's search box. Enter goes to the next match and Shift+Enter to the one
 * before, and Escape closes it. `current` is the index of the match on show. Beside it,
 * a date and time picker calls `onSeekDate` with the moment picked, in milliseconds.
 */
export function CommitSearch({
  query,
  onQueryChange,
  matchCount,
  current,
  onStep,
  onClose,
  focusRequest,
  canSearchOlder,
  isSearchingOlder,
  onSearchOlder,
  canSearchNewer,
  isSearchingNewer,
  onSearchNewer,
  onSeekDate,
  isSeeking,
}) {
  const inputRef = useRef(null);

  // Ctrl+F again while open puts the cursor back here, with the query ready to retype.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequest]);

  const handleKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onStep(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const hasQuery = query.trim() !== '';
  const count = !hasQuery
    ? null
    : matchCount === 0
      ? 'No matches'
      : `${current + 1} of ${matchCount}`;

  return (
    <div className={styles.search} role="search">
      <Input
        ref={inputRef}
        size="small"
        className={styles.input}
        prefix={<SearchOutlined />}
        placeholder="Search commits"
        aria-label="Search commits"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={handleKeyDown}
        suffix={count && <span className={styles.count}>{count}</span>}
      />
      <Tooltip title="Previous match (Shift+Enter)">
        <Button
          size="small"
          type="text"
          icon={<UpOutlined />}
          aria-label="Previous match"
          disabled={matchCount === 0}
          onClick={() => onStep(-1)}
        />
      </Tooltip>
      <Tooltip title="Next match (Enter)">
        <Button
          size="small"
          type="text"
          icon={<DownOutlined />}
          aria-label="Next match"
          disabled={matchCount === 0}
          onClick={() => onStep(1)}
        />
      </Tooltip>
      {/* No tooltip: it would sit over the open calendar. */}
      <DatePicker
        size="small"
        className={styles.date}
        showTime={{ format: 'HH:mm' }}
        format="YYYY-MM-DD HH:mm"
        placeholder="Go to date"
        aria-label="Go to the last commit made by a date and time"
        // Picking only says where to go, so the box empties again for the next time.
        value={null}
        disabled={isSeeking}
        suffix={isSeeking ? <LoadingOutlined /> : <CalendarOutlined />}
        onChange={(date) => date && onSeekDate(date.valueOf())}
      />
      {hasQuery && canSearchNewer && (
        <Tooltip title="Only the commits loaded so far are searched">
          <Button size="small" loading={isSearchingNewer} onClick={onSearchNewer}>
            Load newer
          </Button>
        </Tooltip>
      )}
      {hasQuery && canSearchOlder && (
        <Tooltip title="Only the commits loaded so far are searched">
          <Button size="small" loading={isSearchingOlder} onClick={onSearchOlder}>
            Load older
          </Button>
        </Tooltip>
      )}
      <Tooltip title="Close (Esc)">
        <Button
          size="small"
          type="text"
          icon={<CloseOutlined />}
          aria-label="Close search"
          onClick={onClose}
        />
      </Tooltip>
    </div>
  );
}
