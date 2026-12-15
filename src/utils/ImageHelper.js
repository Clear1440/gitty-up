/** The images the server sends whole: see server/utils/ImageHelper.js. */
const IMAGE_FILE = /\.(apng|avif|bmp|gif|ico|jfif|jpe?g|png|webp)$/i;

export class ImageHelper {
  /** Whether a file is an image to show as a picture, going by its extension. */
  static isImage(path) {
    return IMAGE_FILE.test(path ?? '');
  }
}
