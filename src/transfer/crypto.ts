/**
 * Crypto utilities for Appwrite encryption/decryption
 *
 * Appwrite uses AES-128-GCM encryption with the following format:
 * {
 *   "data": "base64_encrypted_data",
 *   "method": "aes-128-gcm",
 *   "iv": "hex_encoded_iv",
 *   "tag": "hex_encoded_tag",
 *   "version": "1"
 * }
 */

import crypto from 'crypto';

const CIPHER_METHOD = 'aes-128-gcm';
const IV_LENGTH = 12; // 96 bits for GCM
const TAG_LENGTH = 16; // 128 bits
const KEY_LENGTH = 16; // 128 bits for AES-128

/**
 * Normalize key to exactly 16 bytes for AES-128
 * PHP's openssl_encrypt pads short keys with null bytes and truncates long keys.
 * Node.js crypto is strict, so we must do this manually.
 * Also trims whitespace that might come from copy/paste of env vars.
 */
function normalizeKey(key: string): Buffer {
  // Trim whitespace that might come from copy/paste
  const trimmedKey = key.trim();
  const keyBuffer = Buffer.from(trimmedKey, 'utf8');

  if (keyBuffer.length === KEY_LENGTH) {
    return keyBuffer;
  }

  if (keyBuffer.length > KEY_LENGTH) {
    // Truncate to 16 bytes (same as PHP)
    return keyBuffer.subarray(0, KEY_LENGTH);
  }

  // Pad with null bytes to 16 bytes (same as PHP)
  const paddedKey = Buffer.alloc(KEY_LENGTH, 0);
  keyBuffer.copy(paddedKey);
  return paddedKey;
}

export interface EncryptedValue {
  data: string;
  method: string;
  iv: string;
  tag: string;
  version: string;
}

/**
 * Check if a value is an Appwrite encrypted JSON
 */
export function isEncryptedValue(value: unknown): value is string {
  if (typeof value !== 'string') return false;

  try {
    const parsed = JSON.parse(value);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'data' in parsed &&
      'method' in parsed &&
      'iv' in parsed &&
      'tag' in parsed &&
      'version' in parsed
    );
  } catch {
    return false;
  }
}

/**
 * Parse an encrypted value JSON
 */
export function parseEncryptedValue(value: string): EncryptedValue | null {
  try {
    const parsed = JSON.parse(value);
    if (
      typeof parsed.data === 'string' &&
      typeof parsed.method === 'string' &&
      typeof parsed.iv === 'string' &&
      typeof parsed.tag === 'string' &&
      typeof parsed.version === 'string'
    ) {
      return parsed as EncryptedValue;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Decrypt an Appwrite encrypted value
 */
export function decrypt(encryptedJson: string, key: string): string | null {
  const encrypted = parseEncryptedValue(encryptedJson);
  if (!encrypted) return null;

  try {
    const iv = Buffer.from(encrypted.iv, 'hex');
    const tag = Buffer.from(encrypted.tag, 'hex');
    const data = Buffer.from(encrypted.data, 'base64');
    const normalizedKey = normalizeKey(key);

    const decipher = crypto.createDecipheriv(
      encrypted.method as crypto.CipherGCMTypes,
      normalizedKey,
      iv
    );
    decipher.setAuthTag(tag);

    let decrypted = decipher.update(data);
    decrypted = Buffer.concat([decrypted, decipher.final()]);

    return decrypted.toString('utf8');
  } catch (error) {
    console.error('Decryption failed:', error);
    return null;
  }
}

/**
 * Encrypt a value using Appwrite's format
 */
export function encrypt(plaintext: string, key: string, version: string = '1'): string {
  const iv = crypto.randomBytes(IV_LENGTH);
  const normalizedKey = normalizeKey(key);

  const cipher = crypto.createCipheriv(CIPHER_METHOD, normalizedKey, iv);

  let encrypted = cipher.update(plaintext, 'utf8');
  encrypted = Buffer.concat([encrypted, cipher.final()]);

  const tag = cipher.getAuthTag();

  const result: EncryptedValue = {
    data: encrypted.toString('base64'),
    method: CIPHER_METHOD,
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    version: version,
  };

  return JSON.stringify(result);
}

/**
 * Re-encrypt a value from source key to destination key
 */
export function reencrypt(
  encryptedJson: string,
  sourceKey: string,
  destKey: string,
  destVersion: string = '1'
): string | null {
  // First decrypt with source key
  const decrypted = decrypt(encryptedJson, sourceKey);
  if (decrypted === null) {
    return null;
  }

  // Then encrypt with destination key
  return encrypt(decrypted, destKey, destVersion);
}

/**
 * Re-encrypt an object's encrypted fields
 * Recursively traverses the object and re-encrypts any encrypted values
 */
export function reencryptObject(
  obj: Record<string, unknown>,
  sourceKey: string,
  destKey: string,
  destVersion: string = '1'
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string' && isEncryptedValue(value)) {
      const reencrypted = reencrypt(value, sourceKey, destKey, destVersion);
      result[key] = reencrypted !== null ? reencrypted : value;
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      result[key] = reencryptObject(value as Record<string, unknown>, sourceKey, destKey, destVersion);
    } else {
      result[key] = value;
    }
  }

  return result;
}

/**
 * Configuration for crypto operations during transfer
 */
export interface CryptoConfig {
  enabled: boolean;
  sourceKey: string;
  destKey: string;
  destVersion?: string;
}

/**
 * Re-encrypt a single field if crypto is enabled and value is encrypted
 */
export function reencryptField(
  value: string | null | undefined,
  config: CryptoConfig | null
): string | null | undefined {
  if (!config?.enabled || value === null || value === undefined) {
    return value;
  }

  if (!isEncryptedValue(value)) {
    return value;
  }

  const reencrypted = reencrypt(value, config.sourceKey, config.destKey, config.destVersion || '1');
  return reencrypted !== null ? reencrypted : value;
}
