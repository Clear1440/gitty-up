import { DownOutlined, UpOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import clsx from 'clsx';
import { useLayoutEffect, useRef, useState } from 'react';
import { TextHelper } from '../../../utils/TextHelper.js';
import { findRuns, findStep, nearestRun, positionOf, toMark } from './changeRuns.js';
import styles from './DiffScroller.module.css';

const NOTHING = { runs: [], deleted: [], added: [], lineHeight: 0, contentHeight: 0, height: 0 };

/** Where every changed line sits in what scrolls, as drawn: a line that wraps is taller. */
function measure(scroller) {
  const { scrollHeight, clientHeight, scrollTop } = scroller;
  // With nothing to scroll to, every change is on screen already.
  if (scrollHeight <= clientHeight + 1) return NOTHING;
  const origin = scroller.getBoundingClientRect().top - scrollTop;
  const lines = [...scroller.querySelectorAll('[data-change]')].map((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { kind: element.dataset.change, top: top - origin, bottom: bottom - origin };
  });
  return {
    ...findRuns(lines),
    lineHeight: lines.length > 0 ? lines[0].bottom - lines[0].top : 0,
    contentHeight: scrollHeight,
    height: clientHeight,
  };
}

/**
 * A strip beside a diff's scrollbar with a mark wherever something changed, deletions on
 * its left and additions on its right. Its buttons step through the changes, and a click
 * on it goes to the nearest. It is left out when the whole diff is in view.
 */
function ChangeRuler({ scrollerRef, contentRef }) {
  const [layout, setLayout] = useState(NOTHING);
  const [current, setCurrent] = useState(null);
  /** Where going to a change left the view, to tell the user's own scrolling from it. */
  const settledAt = useRef(null);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    const update = () => {
      setLayout(measure(scroller));
      setCurrent(null);
    };
    const onScroll = () => {
      if (Math.abs(scroller.scrollTop - settledAt.current) > 1) setCurrent(null);
    };

    update();
    // Lines move when the pane is resized or others wrap, and change when some are staged.
    const resizes = new ResizeObserver(update);
    resizes.observe(scroller);
    resizes.observe(content);
    const rows = new MutationObserver((changes) => {
      const isRow = (node) => node.matches?.('[data-change]') || node.querySelector?.('[data-change]');
      // Pointing at a line adds its buttons, which moves nothing.
      if (changes.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some(isRow))) {
        update();
      }
    });
    rows.observe(content, { childList: true, subtree: true });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      resizes.disconnect();
      rows.disconnect();
      scroller.removeEventListener('scroll', onScroll);
    };
  }, [scrollerRef, contentRef]);

  const { runs, deleted, added, lineHeight, contentHeight, height } = layout;
  if (runs.length === 0) return null;

  const scrollTopFor = (run) => Math.min(positionOf(run, lineHeight), contentHeight - height);

  const goTo = (index) => {
    if (index === -1) return;
    const scroller = scrollerRef.current;
    scroller.scrollTop = scrollTopFor(runs[index]);
    settledAt.current = scroller.scrollTop;
    setCurrent(index);
  };
  const step = (by) =>
    goTo(
      findStep(runs.map(scrollTopFor), {
        scrollTop: scrollerRef.current.scrollTop,
        current,
        step: by,
      }),
    );

  const place =
    current === null
      ? TextHelper.countOf(runs.length, 'change')
      : `change ${current + 1} of ${runs.length}`;
  const stepButton = (label, icon, by) => (
    <Button
      className={styles.step}
      type="text"
      size="small"
      icon={icon}
      title={`${label} (${place})`}
      aria-label={label}
      onClick={() => step(by)}
    />
  );
  // In percent of the strip, so the marks fit it whatever height the buttons leave.
  const percent = (span) => {
    const mark = toMark(span, contentHeight, height);
    return { top: `${(mark.top / height) * 100}%`, height: `${(mark.height / height) * 100}%` };
  };
  const drawMarks = (spans, className) =>
    spans.map((span) => (
      <span key={span.top} className={clsx(styles.mark, className)} style={percent(span)} />
    ));

  return (
    <div className={styles.ruler}>
      {stepButton('Previous change', <UpOutlined />, -1)}
      {/* The buttons do the same from the keyboard. */}
      <div
        className={styles.track}
        title="Click a mark to go to that change"
        aria-hidden="true"
        onClick={(event) => {
          const { top, height: trackHeight } = event.currentTarget.getBoundingClientRect();
          goTo(nearestRun(runs, ((event.clientY - top) / trackHeight) * contentHeight));
        }}
      >
        {drawMarks(deleted, styles.deletedMark)}
        {drawMarks(added, styles.addedMark)}
        {current !== null && runs[current] && (
          <span className={clsx(styles.mark, styles.currentMark)} style={percent(runs[current])} />
        )}
      </div>
      {stepButton('Next change', <DownOutlined />, 1)}
    </div>
  );
}

/**
 * What a diff scrolls in. `ref` is the scroller. With `showRuler` it has a ruler of its
 * changes beside it, for whole files: a diff of just the hunks is nearly all changes.
 */
export function DiffScroller({ ref, showRuler = false, children }) {
  const ownRef = useRef(null);
  const scrollerRef = ref ?? ownRef;
  const contentRef = useRef(null);

  return (
    <div className={styles.frame}>
      <div ref={scrollerRef} className={styles.scroller}>
        <div ref={contentRef}>{children}</div>
      </div>
      {showRuler && <ChangeRuler scrollerRef={scrollerRef} contentRef={contentRef} />}
    </div>
  );
}
