// QR codes for batch labels. Uses the vendored qrcode-generator (MIT, Kazuhiko Arase),
// see ./vendor/qrcode-generator.js, so no extra npm dependency is needed in the image build.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: vendored UMD module without types
import qrcode from './vendor/qrcode-generator';

/** SVG markup of a QR code for `text` (error correction M, scales to its container). */
export function qrSvg(text: string, margin = 2): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = (qrcode as any)(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin, scalable: true });
}
