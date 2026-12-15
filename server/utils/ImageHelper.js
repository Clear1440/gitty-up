import path from 'node:path';

/**
 * The images browsers can show, by extension. SVG is left out, as it is text, which is
 * better read and staged as a diff. The client has its own list, in src/utils/ImageHelper.js.
 */
const IMAGE_TYPES = {
  '.apng': 'image/apng',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.jfif': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export class ImageHelper {
  /** The media type of an image file, or undefined for any other file. */
  static typeOf(filePath) {
    return IMAGE_TYPES[path.extname(filePath).toLowerCase()];
  }
}
