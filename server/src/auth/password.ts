import crypto from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const MAXMEM = 64 * 1024 * 1024;
const MAX_CONCURRENT_SCRYPT = 2;
const MAX_SCRYPT_QUEUE = 16;
const HEX_PATTERN = /^[0-9a-f]+$/i;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

export class ScryptBusyError extends Error {
  public readonly statusCode = 503;

  constructor() {
    super('Authentication service is busy. Please try again shortly.');
    this.name = 'ScryptBusyError';
  }
}

let activeScrypt = 0;
const scryptWaitQueue: Array<() => void> = [];

async function acquireScryptSlot(): Promise<void> {
  if (activeScrypt < MAX_CONCURRENT_SCRYPT) {
    activeScrypt += 1;
    return;
  }
  if (scryptWaitQueue.length >= MAX_SCRYPT_QUEUE) {
    throw new ScryptBusyError();
  }
  await new Promise<void>((resolve) => {
    scryptWaitQueue.push(resolve);
  });
}

function releaseScryptSlot(): void {
  const next = scryptWaitQueue.shift();
  if (next) {
    next();
  } else {
    activeScrypt -= 1;
  }
}

async function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  await acquireScryptSlot();
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      });
    });
  } finally {
    releaseScryptSlot();
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES);
  const derived = await scryptAsync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  if (
    typeof password !== 'string' ||
    typeof storedHash !== 'string' ||
    storedHash.length === 0 ||
    storedHash === '!disabled'
  ) {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6) {
    return false;
  }

  const [scheme, nStr, rStr, pStr, saltHex, hashHex] = parts;
  if (scheme !== 'scrypt') {
    return false;
  }

  if (
    !POSITIVE_INT_PATTERN.test(nStr) ||
    !POSITIVE_INT_PATTERN.test(rStr) ||
    !POSITIVE_INT_PATTERN.test(pStr)
  ) {
    return false;
  }

  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);

  if (
    !Number.isSafeInteger(N) ||
    !Number.isSafeInteger(r) ||
    !Number.isSafeInteger(p) ||
    N > 131072 ||
    r > 16 ||
    p > 4
  ) {
    return false;
  }

  if (
    saltHex.length === 0 ||
    saltHex.length % 2 !== 0 ||
    !HEX_PATTERN.test(saltHex) ||
    hashHex.length === 0 ||
    hashHex.length % 2 !== 0 ||
    !HEX_PATTERN.test(hashHex)
  ) {
    return false;
  }

  const saltBuf = Buffer.from(saltHex, 'hex');
  const expectedBuf = Buffer.from(hashHex, 'hex');
  if (expectedBuf.length === 0 || expectedBuf.length > 128) {
    return false;
  }

  try {
    const derived = await scryptAsync(password, saltBuf, expectedBuf.length, {
      N,
      r,
      p,
      maxmem: MAXMEM,
    });
    if (derived.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(derived, expectedBuf);
  } catch (err) {
    if (err instanceof ScryptBusyError) {
      throw err;
    }
    return false;
  }
}

let dummyPasswordHashPromise: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = hashPassword(
      crypto.randomBytes(16).toString('hex')
    ).catch((err: unknown) => {
      dummyPasswordHashPromise = null;
      throw err;
    });
  }
  return dummyPasswordHashPromise;
}

export async function dummyVerifyPassword(password: string): Promise<void> {
  const dummyHash = await getDummyPasswordHash();
  await verifyPassword(password, dummyHash);
}
