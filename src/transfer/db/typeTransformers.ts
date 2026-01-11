/**
 * Type Transformers
 *
 * Data transformation logic for converting attribute values between types
 * during transfer. Handles type conversions and encryption state changes.
 */

import { encrypt, decrypt, reencryptField, isEncryptedValue } from '../crypto.js';
import type { CryptoConfig } from '../types.js';
import type {
  AttributeModification,
  AttributeModificationMap,
  EncryptionChange,
  TypeChange,
} from '../attributeModifications.js';

/**
 * Transform a value from one attribute type to another
 */
export function transformValue(
  value: unknown,
  fromType: string,
  toType: string,
  options?: { elements?: string[]; size?: number }
): unknown {
  // Null/undefined pass through
  if (value === null || value === undefined) {
    return value;
  }

  // Same type - no transform needed
  if (fromType === toType) {
    return value;
  }

  // Handle array values
  if (Array.isArray(value)) {
    return value.map((item) => transformValue(item, fromType, toType, options));
  }

  // Type conversion matrix
  const conversionKey = `${fromType}->${toType}`;

  switch (conversionKey) {
    // String to other types
    case 'string->integer':
      return stringToInteger(value);
    case 'string->float':
      return stringToFloat(value);
    case 'string->boolean':
      return stringToBoolean(value);
    case 'string->datetime':
      return stringToDatetime(value);
    case 'string->enum':
      return stringToEnum(value, options?.elements);

    // Integer to other types
    case 'integer->string':
      return String(value);
    case 'integer->float':
      return Number(value);
    case 'integer->boolean':
      return Boolean(value);

    // Float to other types
    case 'float->string':
      return String(value);
    case 'float->integer':
      return Math.round(Number(value));
    case 'float->boolean':
      return Boolean(value);

    // Boolean to other types
    case 'boolean->string':
      return value ? 'true' : 'false';
    case 'boolean->integer':
      return value ? 1 : 0;
    case 'boolean->float':
      return value ? 1.0 : 0.0;

    // Datetime to other types
    case 'datetime->string':
      return String(value);

    // Enum to other types
    case 'enum->string':
      return String(value);

    // Email/IP/URL to string (they are string subtypes)
    case 'email->string':
    case 'ip->string':
    case 'url->string':
      return String(value);

    // String to email/ip/url (validation only - pass through if valid)
    case 'string->email':
      return validateEmail(value) ? String(value) : null;
    case 'string->ip':
      return validateIp(value) ? String(value) : null;
    case 'string->url':
      return validateUrl(value) ? String(value) : null;

    default:
      // Attempt string conversion as fallback
      return String(value);
  }
}

/**
 * Handle encryption state changes for an attribute value
 */
export function handleEncryptionChange(
  value: string | null | undefined,
  fromEncrypted: boolean,
  toEncrypted: boolean,
  cryptoConfig: CryptoConfig | null
): string | null | undefined {
  // No value - nothing to do
  if (value === null || value === undefined) {
    return value;
  }

  // No change in encryption state
  if (fromEncrypted === toEncrypted) {
    if (fromEncrypted && toEncrypted && cryptoConfig?.enabled) {
      // Both encrypted - re-encrypt with new key (existing behavior)
      return reencryptField(value, cryptoConfig);
    }
    return value;
  }

  // Crypto config required for encryption operations
  if (!cryptoConfig?.enabled) {
    // Without crypto config, we can't encrypt/decrypt
    // Return value as-is (may cause issues, but better than crashing)
    return value;
  }

  if (fromEncrypted && !toEncrypted) {
    // Decrypt: user explicitly marked source as encrypted, wants plaintext
    // Always attempt decryption - don't silently skip if isEncryptedValue fails
    const decrypted = decrypt(value, cryptoConfig.sourceKey);
    if (decrypted === null) {
      // Provide helpful error with value preview
      const preview = value.length > 80 ? value.substring(0, 80) + '...' : value;
      throw new Error(`Decryption failed. Verify source OPENSSL key is correct. Value: ${preview}`);
    }
    return decrypted;
  }

  if (!fromEncrypted && toEncrypted) {
    // Encrypt: source not encrypted -> dest encrypted
    return encrypt(value, cryptoConfig.destKey, cryptoConfig.destVersion || '1');
  }

  // Shouldn't reach here, but return value as fallback
  return value;
}

/**
 * Apply all modifications to a document value
 */
export function transformDocumentValue(
  colName: string,
  value: unknown,
  collectionKey: string,
  modifications: AttributeModificationMap | undefined,
  cryptoConfig: CryptoConfig | null
): unknown {
  if (!modifications) {
    return value;
  }

  // Find modification for this attribute
  // collectionKey is "dbId:collId", we need "dbId:collId:attrKey"
  const modKey = `${collectionKey}:${colName}`;
  const mod = modifications.get(modKey);

  if (!mod) {
    return value;
  }

  let transformedValue = value;

  // Handle type change first (if any)
  if (mod.original.type !== mod.modified.type) {
    transformedValue = transformValue(
      transformedValue,
      mod.original.type,
      mod.modified.type,
      { elements: mod.modified.elements, size: mod.modified.size }
    );
  }

  // Handle encryption change (if any)
  // Use Boolean() to normalize undefined/null to false - prevents mismatch where
  // condition passes (undefined !== false) but then both get coerced to false
  const originalEncrypt = Boolean(mod.original.encrypt);
  const modifiedEncrypt = Boolean(mod.modified.encrypt);

  if (originalEncrypt !== modifiedEncrypt) {
    // Handle string values
    if (typeof transformedValue === 'string' || transformedValue === null) {
      transformedValue = handleEncryptionChange(
        transformedValue as string | null,
        originalEncrypt,
        modifiedEncrypt,
        cryptoConfig
      );
    }
    // Handle encrypted envelope objects (parsed by parseJsonIfNeeded)
    // Appwrite encrypted envelope: {data, method, iv, tag, version}
    else if (typeof transformedValue === 'object' && !Array.isArray(transformedValue) && transformedValue !== null) {
      const envelope = transformedValue as Record<string, unknown>;
      if (envelope.data && envelope.method && envelope.iv && envelope.tag && envelope.version) {
        // Stringify envelope and handle encryption change
        const stringified = JSON.stringify(transformedValue);
        transformedValue = handleEncryptionChange(
          stringified,
          originalEncrypt,
          modifiedEncrypt,
          cryptoConfig
        );
      }
    }
  }

  return transformedValue;
}

/**
 * Get the set of attribute keys that need encryption handling for a collection
 */
export function getEncryptedAttributeKeys(
  collectionKey: string,
  modifications: AttributeModificationMap | undefined,
  originalEncryptedAttrs: Set<string> | undefined
): Set<string> {
  const result = new Set<string>(originalEncryptedAttrs || []);

  if (!modifications) {
    return result;
  }

  // Check modifications for encryption changes
  for (const [key, mod] of modifications) {
    // Key format: "dbId:collId:attrKey"
    if (!key.startsWith(collectionKey + ':')) continue;

    const attrKey = key.split(':')[2];
    if (!attrKey) continue;

    if (mod.modified.encrypt) {
      // Encryption enabled - add to set
      result.add(attrKey);
    } else if (mod.original.encrypt && !mod.modified.encrypt) {
      // Encryption disabled - remove from set
      result.delete(attrKey);
    }
  }

  return result;
}

function stringToInteger(value: unknown): number {
  const str = String(value).trim();
  const num = parseInt(str, 10);
  return isNaN(num) ? 0 : num;
}

function stringToFloat(value: unknown): number {
  const str = String(value).trim();
  const num = parseFloat(str);
  return isNaN(num) ? 0.0 : num;
}

function stringToBoolean(value: unknown): boolean {
  const str = String(value).toLowerCase().trim();
  return str === 'true' || str === '1' || str === 'yes' || str === 'on';
}

function stringToDatetime(value: unknown): string {
  const str = String(value).trim();

  // If already in ISO format, return as-is
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(str)) {
    return str;
  }

  // Try to parse and convert to ISO
  const date = new Date(str);
  if (isNaN(date.getTime())) {
    // Invalid date - return current time
    return new Date().toISOString();
  }

  return date.toISOString();
}

function stringToEnum(value: unknown, elements?: string[]): string {
  const str = String(value).trim();

  if (elements && elements.length > 0) {
    // Check if value is in allowed elements
    if (elements.includes(str)) {
      return str;
    }
    // Return first element as default if value not in enum
    return elements[0];
  }

  return str;
}

function validateEmail(value: unknown): boolean {
  const str = String(value).trim();
  // Basic email regex
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str);
}

function validateIp(value: unknown): boolean {
  const str = String(value).trim();
  // IPv4 or IPv6 basic validation
  const ipv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(str);
  const ipv6 = /^([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}$/.test(str) ||
               /^::([0-9a-fA-F]{1,4}:){0,6}[0-9a-fA-F]{1,4}$/.test(str);
  return ipv4 || ipv6;
}

function validateUrl(value: unknown): boolean {
  const str = String(value).trim();
  try {
    new URL(str);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if a type conversion is supported
 */
export function isTypeConversionSupported(fromType: string, toType: string): boolean {
  if (fromType === toType) return true;

  // Relationship type cannot be changed
  if (fromType === 'relationship' || toType === 'relationship') {
    return false;
  }

  // Define supported conversions
  const supportedConversions: Record<string, string[]> = {
    string: ['integer', 'float', 'boolean', 'datetime', 'email', 'ip', 'url', 'enum'],
    integer: ['string', 'float', 'boolean'],
    float: ['string', 'integer', 'boolean'],
    boolean: ['string', 'integer', 'float'],
    datetime: ['string'],
    email: ['string'],
    ip: ['string'],
    url: ['string'],
    enum: ['string'],
  };

  const allowed = supportedConversions[fromType];
  return allowed ? allowed.includes(toType) : false;
}

/**
 * Get warning messages for a type conversion
 */
export function getTypeConversionWarnings(
  fromType: string,
  toType: string,
  options?: { fromSize?: number; toSize?: number }
): string[] {
  const warnings: string[] = [];

  // Size reduction warning for strings
  if (
    fromType === 'string' &&
    toType === 'string' &&
    options?.fromSize &&
    options?.toSize &&
    options.toSize < options.fromSize
  ) {
    warnings.push(`Reducing size from ${options.fromSize} to ${options.toSize} may truncate data`);
  }

  // Precision loss warnings
  if (fromType === 'float' && toType === 'integer') {
    warnings.push('Converting float to integer will round values (lose decimal precision)');
  }

  if (fromType === 'string' && (toType === 'integer' || toType === 'float')) {
    warnings.push('Non-numeric strings will be converted to 0');
  }

  if (fromType === 'string' && toType === 'boolean') {
    warnings.push('Only "true", "1", "yes", "on" become true; all others become false');
  }

  if (fromType === 'string' && toType === 'enum') {
    warnings.push('Values not in enum elements will be set to first element');
  }

  if ((fromType === 'string' && toType === 'email') ||
      (fromType === 'string' && toType === 'ip') ||
      (fromType === 'string' && toType === 'url')) {
    warnings.push(`Invalid ${toType} values will be set to null`);
  }

  return warnings;
}
