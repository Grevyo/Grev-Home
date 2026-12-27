// @ts-check
// Runs the barcode reader away from the page, so the live picture stays smooth. Given a camera frame, answers with what it read.
import { readBarcode, sure } from './barcode-reader.js';

/** @type {OffscreenCanvas | null} */
let canvas = null;
/** What's been looked at already, so door frames and the like aren't read over and over. @type {import('./barcode-reader.js').Known} */
const known = [];
self.onmessage = (/** @type {MessageEvent<ImageBitmap>} */ e) => {
  const frame = e.data;
  const { width: w, height: h } = frame;
  if (!canvas || canvas.width !== w || canvas.height !== h) canvas = new OffscreenCanvas(w, h);
  const context = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
  context.drawImage(frame, 0, 0);
  frame.close();
  const dots = context.getImageData(0, 0, w, h).data;
  const data = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = 0.3 * dots[j] + 0.59 * dots[j + 1] + 0.11 * dots[j + 2];
  const read = readBarcode({ data, w, h }, 3, known);
  self.postMessage({ read, sure: sure(read) });
};
