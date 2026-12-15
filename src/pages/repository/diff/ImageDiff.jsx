import { Alert, Empty, Image, Spin } from 'antd';
import { useState } from 'react';
import { TextHelper } from '../../../utils/TextHelper.js';
import styles from './ImageDiff.module.css';

/** One version of the image, over squares that show where it is see-through. */
function Version({ title, kind, image }) {
  const [pixels, setPixels] = useState(null);
  const [failed, setFailed] = useState(false);

  const renderImage = () => {
    if (!image.data) return <p className={styles.notice}>Too large to show here.</p>;
    if (failed) return <p className={styles.notice}>This file could not be read as an image.</p>;
    return (
      <div className={styles.image}>
        <Image
          src={`data:${image.type};base64,${image.data}`}
          alt={title}
          onLoad={({ target }) =>
            setPixels({ width: target.naturalWidth, height: target.naturalHeight })
          }
          onError={() => setFailed(true)}
        />
      </div>
    );
  };

  return (
    <figure className={styles.version}>
      <figcaption className={styles.caption}>
        <span className={styles[kind]}>{title}</span>
        <span>
          {pixels && `${pixels.width} × ${pixels.height} · `}
          {TextHelper.fileSize(image.size)}
        </span>
      </figcaption>
      {renderImage()}
    </figure>
  );
}

/**
 * What changed in an image: both versions, or the one there is when it was added or
 * deleted. `query` is one of the image queries in queries/git.js. A click opens an image
 * larger. Nothing in it can be staged by the line, so files with images have no toolbar.
 */
export function ImageDiff({ query }) {
  const { data, error, isPending } = query;
  if (isPending) return <Spin className="centered" />;
  if (error) return <Alert type="error" showIcon title={error.message} />;

  const { before, after } = data;
  if (!before && !after) return <Empty className="centered" description="No image to show" />;
  // Keyed by what each shows, so a new version doesn't keep the last one's size or error.
  const key = (image) => `${image.size}:${image.data?.slice(-64)}`;
  return (
    <div className={styles.versions}>
      {before && (
        <Version
          key={`before:${key(before)}`}
          title={after ? 'Before' : 'Deleted'}
          kind="before"
          image={before}
        />
      )}
      {after && (
        <Version
          key={`after:${key(after)}`}
          title={before ? 'After' : 'Added'}
          kind="after"
          image={after}
        />
      )}
    </div>
  );
}
