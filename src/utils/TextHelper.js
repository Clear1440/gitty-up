/**
 * Wording for text shown to the user. The server has its own copy in
 * server/utils/TextHelper.js, as the two are built and shipped separately.
 */
export class TextHelper {
  /** The singular or plural of a word, to go with `count`. */
  static pluralize(count, singular, plural = `${singular}s`) {
    return count === 1 ? singular : plural;
  }

  /** A count with its word, as in "1 file" or "3 files". */
  static countOf(count, singular, plural) {
    return `${count} ${TextHelper.pluralize(count, singular, plural)}`;
  }

  /** A file's size, as in "820 B", "12.4 KB" or "3.1 MB". */
  static fileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    const isSmall = bytes < 1024 * 1024;
    const size = bytes / (isSmall ? 1024 : 1024 * 1024);
    return `${size.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${isSmall ? 'KB' : 'MB'}`;
  }

  /** Joins names as a sentence would: "a", "a and b", or "a, b and c". */
  static joinWithAnd(names) {
    if (names.length < 2) return names.join('');
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }

  /** Whether `text` contains what was typed in a search box, ignoring case and outer spaces. */
  static includesIgnoringCase(text, query) {
    return text.toLowerCase().includes(query.trim().toLowerCase());
  }
}
