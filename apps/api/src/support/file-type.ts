import type { AttachmentType } from '@supportos/shared-types';

const SIGNATURES: [AttachmentType, (file: Buffer) => boolean][] = [
  ['image/png', (f) => f.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))],
  ['image/jpeg', (f) => f.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))],
  ['image/gif', (f) => /^GIF8[79]a/.test(f.toString('latin1', 0, 6))],
  [
    'image/webp',
    (f) => f.toString('latin1', 0, 4) === 'RIFF' && f.toString('latin1', 8, 12) === 'WEBP',
  ],
  ['application/pdf', (f) => f.toString('latin1', 0, 5) === '%PDF-'],
  ['text/plain', isText],
];

/**
 * What a file really is, judged by its content. The name and the browser's claim are both
 * chosen by the sender, so a script could call itself photo.png. HTML and SVG count as
 * plain text here, and are served as that, so they never run.
 */
export function detectType(file: Buffer): AttachmentType | null {
  return SIGNATURES.find(([, matches]) => matches(file))?.[0] ?? null;
}

function isText(file: Buffer): boolean {
  if (file.length === 0 || file.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(file);
    return true;
  } catch {
    return false;
  }
}
