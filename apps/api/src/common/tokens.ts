import { createHash, randomBytes } from 'node:crypto';

/** 256 random bits: unguessable, so a fast hash is enough to store it safely. */
export const createToken = () => randomBytes(32).toString('base64url');

/** Only hashes are stored, so a leaked database contains no usable tokens. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
