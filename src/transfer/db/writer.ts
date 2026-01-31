/**
 * Database Writer
 *
 * Writes data to destination Appwrite database with preserved timestamps,
 * passwords, TOTP secrets, and other sensitive fields.
 */

import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { DatabaseConnection } from './connection.js';
import type {
  UserData,
  SessionData,
  DocumentData,
  PermissionData,
  IdMapping,
  ProgressCallback,
  ConflictResolution,
  AuthenticatorData,
  AppwriteVersion,
  FunctionData,
  SiteData,
  VariableData,
  PlatformData,
  KeyData,
  DevKeyData,
  WebhookData,
  RuleData,
  InstallationData,
  RepositoryData,
  MessagingProviderData,
  ProjectSettingsData,
  StatsData,
  ScheduleData,
  CryptoConfig,
} from '../types.js';
import { reencryptField, reencryptObject, encrypt, decrypt, isEncryptedValue, type CryptoConfig as CryptoConfigType } from '../crypto.js';
import type { AttributeModificationMap } from '../attributeModifications.js';
import { transformDocumentValue, getEncryptedAttributeKeys, transformValue } from './typeTransformers.js';

const BATCH_SIZE = 50;

/**
 * Helper to sanitize values for SQL - converts undefined to null
 * MySQL2 throws error on undefined values, so we must convert them
 */
function sanitize(value: unknown): unknown {
  return value === undefined ? null : value;
}

/**
 * Sanitize an array of values for SQL
 */
function sanitizeValues(values: unknown[]): unknown[] {
  return values.map(sanitize);
}

/**
 * Transform nested oAuthProviders back to flat format for database
 *
 * Appwrite stores OAuth credentials as flat keys in the database, not nested objects.
 *   Input:  { "google": { appId: "x", secret: "y", enabled: true } }
 *   Output: { "googleAppid": "x", "googleSecret": "y", "googleEnabled": true }
 *
 * This reverse transformation is required when writing back to the database.
 */
function transformOAuthProvidersToFlat(
  nested: Record<string, { enabled: boolean; appId: string; secret: string }>
): Record<string, string | boolean> {
  const result: Record<string, string | boolean> = {};

  for (const [provider, config] of Object.entries(nested)) {
    if (config) {
      result[`${provider}Appid`] = config.appId || '';
      result[`${provider}Secret`] = config.secret || '';
      result[`${provider}Enabled`] = config.enabled || false;
    }
  }

  return result;
}

/**
 * Verification result for encrypted fields
 */
export interface EncryptedFieldVerification {
  written: boolean;
  encrypted: boolean;
  decryptable: boolean;
  providerCount?: number;  // For OAuth providers
}

/**
 * Result of writing project settings
 */
export interface WriteProjectSettingsResult {
  success: boolean;
  action: 'inserted' | 'updated' | 'skipped';
  warnings: string[];
  verification: {
    oAuth: EncryptedFieldVerification;
    smtp: EncryptedFieldVerification;
  };
}

/**
 * Verify an encrypted field was written correctly
 * 1. Check if data exists
 * 2. Check if it's valid encrypted JSON envelope
 * 3. Attempt to decrypt with the destination key
 * 4. For OAuth, count the enabled providers
 */
function verifyEncryptedField(
  fieldValue: string | null | undefined,
  destKey: string | undefined,
  fieldName: 'oAuth' | 'smtp'
): { result: EncryptedFieldVerification; warning?: string } {
  const result: EncryptedFieldVerification = {
    written: false,
    encrypted: false,
    decryptable: false,
  };

  // Check if data was written
  if (!fieldValue || typeof fieldValue !== 'string' || fieldValue.length === 0) {
    return { result, warning: `${fieldName} data was not written to database` };
  }
  result.written = true;

  // Check if it's valid encrypted JSON envelope
  try {
    const envelope = JSON.parse(fieldValue);
    if (envelope.data && envelope.method && envelope.iv && envelope.tag && envelope.version) {
      result.encrypted = true;
    } else {
      return { result, warning: `${fieldName} data missing encryption envelope fields` };
    }
  } catch {
    // Not valid JSON - might be plain text (bad)
    return { result, warning: `${fieldName} data is not valid JSON` };
  }

  // Try to decrypt with destination key
  if (!destKey) {
    return { result, warning: `No destination key provided - cannot verify ${fieldName} decryption` };
  }

  const decrypted = decrypt(fieldValue, destKey);
  if (decrypted === null) {
    return { result, warning: `${fieldName} data cannot be decrypted with destination key` };
  }
  result.decryptable = true;

  // For OAuth, count enabled providers
  if (fieldName === 'oAuth') {
    try {
      const providers = JSON.parse(decrypted);
      let enabledCount = 0;
      // Count providers with Enabled = true
      for (const key of Object.keys(providers)) {
        if (key.endsWith('Enabled') && providers[key] === true) {
          enabledCount++;
        }
      }
      result.providerCount = enabledCount;
    } catch {
      // Could not parse decrypted data
      return { result, warning: 'OAuth data decrypted but could not parse provider list' };
    }
  }

  return { result };
}

/**
 * Write users to destination with all sensitive fields preserved
 */
export async function writeUsers(
  db: DatabaseConnection,
  projectInternalId: string,
  users: UserData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  destVersion: AppwriteVersion = '1.7.4',
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_users`;

  let processed = 0;
  const total = users.length;

  for (const user of users) {
    // Re-encrypt password and mfaRecoveryCodes if crypto config is provided
    const reencryptedPassword = reencryptField(user.password, cryptoConfig || null);
    const reencryptedMfaRecoveryCodes = user.mfaRecoveryCodes
      ? reencryptField(JSON.stringify(user.mfaRecoveryCodes), cryptoConfig || null)
      : null;

    // Check if user already exists
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id, _uid FROM \`${tableName}\` WHERE _uid = ?`,
      [user._uid]
    );

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        idMapping.users.set(String(user._id), String(existing[0]._id));
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        // Update existing user
        await updateUser(db, tableName, user, existing[0]._id, destVersion, reencryptedPassword, reencryptedMfaRecoveryCodes);
        idMapping.users.set(String(user._id), String(existing[0]._id));
      }
    } else {
      // Insert new user
      const newId = await insertUser(db, tableName, user, destVersion, reencryptedPassword, reencryptedMfaRecoveryCodes);
      idMapping.users.set(String(user._id), String(newId));
    }

    processed++;

    if (onProgress && processed % 10 === 0) {
      onProgress({
        phase: 'data',
        resource: 'users',
        current: processed,
        total,
        message: `Writing users ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'users',
      current: total,
      total,
      message: `Completed writing ${total} users`,
    });
  }
}

/**
 * Insert a single user
 */
async function insertUser(
  db: DatabaseConnection,
  tableName: string,
  user: UserData,
  destVersion: AppwriteVersion,
  reencryptedPassword?: string | null,
  reencryptedMfaRecoveryCodes?: string | null
): Promise<number> {
  // Base columns present in both versions
  const baseCols = [
    '_uid', '_createdAt', '_updatedAt', '_permissions',
    'name', 'email', 'phone', 'status', 'labels',
    'password', 'hash', 'hashOptions', 'passwordUpdate', 'passwordHistory',
    'registration', 'emailVerification', 'phoneVerification',
    'mfa', 'mfaRecoveryCodes', 'prefs', 'accessedAt', 'search'
  ];

  // Use re-encrypted values if provided, otherwise use original
  const passwordValue = reencryptedPassword !== undefined ? reencryptedPassword : user.password;
  const mfaRecoveryCodesValue = reencryptedMfaRecoveryCodes !== undefined
    ? reencryptedMfaRecoveryCodes
    : JSON.stringify(user.mfaRecoveryCodes || []);

  const baseValues = [
    user._uid,
    user._createdAt,
    user._updatedAt,
    user._permissions,
    user.name,
    user.email,
    user.phone,
    user.status ? 1 : 0,
    JSON.stringify(user.labels),
    passwordValue,
    user.hash,
    JSON.stringify(user.hashOptions),
    user.passwordUpdate,
    JSON.stringify(user.passwordHistory),
    user.registration,
    user.emailVerification ? 1 : 0,
    user.phoneVerification ? 1 : 0,
    user.mfa ? 1 : 0,
    mfaRecoveryCodesValue,
    JSON.stringify(user.prefs),
    user.accessedAt,
    user.search,
  ];

  // Add 1.8.1-only columns if destination is 1.8.1
  let cols = baseCols;
  let values = baseValues;

  if (destVersion === '1.8.1') {
    cols = [...baseCols, 'emailCanonical', 'emailIsFree', 'emailIsDisposable', 'emailIsCorporate', 'emailIsCanonical'];
    values = [
      ...baseValues,
      user.emailCanonical ?? null,
      user.emailIsFree != null ? (user.emailIsFree ? 1 : 0) : null,
      user.emailIsDisposable != null ? (user.emailIsDisposable ? 1 : 0) : null,
      user.emailIsCorporate != null ? (user.emailIsCorporate ? 1 : 0) : null,
      user.emailIsCanonical != null ? (user.emailIsCanonical ? 1 : 0) : null,
    ];
  }

  const colNames = cols.map(c => `\`${c}\``).join(', ');
  const placeholders = cols.map(() => '?').join(', ');

  const result = await db.execute(`
    INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})
  `, values);

  return result.insertId;
}

/**
 * Update an existing user
 */
async function updateUser(
  db: DatabaseConnection,
  tableName: string,
  user: UserData,
  destId: number,
  destVersion: AppwriteVersion,
  reencryptedPassword?: string | null,
  reencryptedMfaRecoveryCodes?: string | null
): Promise<void> {
  // Base SET clauses present in both versions
  const baseSetClauses = [
    '_createdAt = ?', '_updatedAt = ?', '_permissions = ?',
    'name = ?', 'email = ?', 'phone = ?', 'status = ?', 'labels = ?',
    'password = ?', 'hash = ?', 'hashOptions = ?', 'passwordUpdate = ?', 'passwordHistory = ?',
    'registration = ?', 'emailVerification = ?', 'phoneVerification = ?',
    'mfa = ?', 'mfaRecoveryCodes = ?', 'prefs = ?', 'accessedAt = ?', 'search = ?'
  ];

  // Use re-encrypted values if provided, otherwise use original
  const passwordValue = reencryptedPassword !== undefined ? reencryptedPassword : user.password;
  const mfaRecoveryCodesValue = reencryptedMfaRecoveryCodes !== undefined
    ? reencryptedMfaRecoveryCodes
    : JSON.stringify(user.mfaRecoveryCodes || []);

  const baseValues = [
    user._createdAt,
    user._updatedAt,
    user._permissions,
    user.name,
    user.email,
    user.phone,
    user.status ? 1 : 0,
    JSON.stringify(user.labels),
    passwordValue,
    user.hash,
    JSON.stringify(user.hashOptions),
    user.passwordUpdate,
    JSON.stringify(user.passwordHistory),
    user.registration,
    user.emailVerification ? 1 : 0,
    user.phoneVerification ? 1 : 0,
    user.mfa ? 1 : 0,
    mfaRecoveryCodesValue,
    JSON.stringify(user.prefs),
    user.accessedAt,
    user.search,
  ];

  // Add 1.8.1-only columns if destination is 1.8.1
  let setClauses = baseSetClauses;
  let values = baseValues;

  if (destVersion === '1.8.1') {
    setClauses = [
      ...baseSetClauses,
      'emailCanonical = ?', 'emailIsFree = ?', 'emailIsDisposable = ?',
      'emailIsCorporate = ?', 'emailIsCanonical = ?'
    ];
    values = [
      ...baseValues,
      user.emailCanonical ?? null,
      user.emailIsFree != null ? (user.emailIsFree ? 1 : 0) : null,
      user.emailIsDisposable != null ? (user.emailIsDisposable ? 1 : 0) : null,
      user.emailIsCorporate != null ? (user.emailIsCorporate ? 1 : 0) : null,
      user.emailIsCanonical != null ? (user.emailIsCanonical ? 1 : 0) : null,
    ];
  }

  // Add destId for WHERE clause
  values.push(destId);

  await db.execute(`
    UPDATE \`${tableName}\` SET ${setClauses.join(', ')} WHERE _id = ?
  `, values);
}

/**
 * Write sessions to destination
 * CRITICAL: Must remap userInternalId to destination user's internal ID
 */
export async function writeSessions(
  db: DatabaseConnection,
  projectInternalId: string,
  sessions: SessionData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_sessions`;

  let processed = 0;
  let skipped = 0;
  const total = sessions.length;

  for (const session of sessions) {
    // CRITICAL: Remap userInternalId to destination user's internal ID
    const destUserInternalId = idMapping.users.get(session.userInternalId);
    if (!destUserInternalId) {
      // Skip session if source user wasn't transferred
      skipped++;
      processed++;
      continue;
    }

    // Re-encrypt tokens and secret if crypto config is provided
    const accessToken = reencryptField(session.providerAccessToken, cryptoConfig || null);
    const refreshToken = reencryptField(session.providerRefreshToken, cryptoConfig || null);
    const sessionSecret = reencryptField(session.secret, cryptoConfig || null);

    // Check if session already exists
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [session._uid]
    );

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        await db.execute(`
          UPDATE \`${tableName}\` SET
            _createdAt = ?, _updatedAt = ?,
            userInternalId = ?, userId = ?,
            provider = ?, providerUid = ?,
            providerAccessToken = ?, providerAccessTokenExpiry = ?,
            providerRefreshToken = ?,
            secret = ?, expire = ?, factors = ?,
            countryCode = ?
          WHERE _id = ?
        `, [
          session._createdAt, session._updatedAt,
          destUserInternalId, session.userId,  // Use remapped userInternalId
          session.provider, session.providerUid,
          accessToken, session.providerAccessTokenExpiry,
          refreshToken,
          sessionSecret, session.expire, JSON.stringify(session.factors),
          session.countryCode,
          existing[0]._id,
        ]);
      }
    } else {
      await db.execute(`
        INSERT INTO \`${tableName}\` (
          _uid, _createdAt, _updatedAt,
          userInternalId, userId,
          provider, providerUid,
          providerAccessToken, providerAccessTokenExpiry,
          providerRefreshToken,
          secret, expire, factors,
          countryCode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        session._uid, session._createdAt, session._updatedAt,
        destUserInternalId, session.userId,  // Use remapped userInternalId
        session.provider, session.providerUid,
        accessToken, session.providerAccessTokenExpiry,
        refreshToken,
        sessionSecret, session.expire, JSON.stringify(session.factors),
        session.countryCode,
      ]);
    }

    processed++;

    if (onProgress && processed % 10 === 0) {
      onProgress({
        phase: 'data',
        resource: 'sessions',
        current: processed,
        total,
        message: `Writing sessions ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'sessions',
      current: total,
      total,
      message: `Completed writing ${total - skipped} sessions (${skipped} skipped - user not found)`,
    });
  }
}

/**
 * Write authenticators (TOTP/MFA data) to destination
 * CRITICAL: Must remap userInternalId to destination user's internal ID
 */
export async function writeAuthenticators(
  db: DatabaseConnection,
  projectInternalId: string,
  authenticators: AuthenticatorData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_authenticators`;

  let processed = 0;
  let skipped = 0;
  const total = authenticators.length;

  for (const auth of authenticators) {
    // CRITICAL: Remap userInternalId to destination user's internal ID
    const destUserInternalId = idMapping.users.get(auth.userInternalId);
    if (!destUserInternalId) {
      // Skip authenticator if source user wasn't transferred
      skipped++;
      processed++;
      continue;
    }

    // Re-encrypt data field if crypto config is provided
    const authData = reencryptField(auth.data, cryptoConfig || null);

    // Check if authenticator already exists
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [auth._uid]
    );

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        await db.execute(`
          UPDATE \`${tableName}\` SET
            _createdAt = ?, _updatedAt = ?, _permissions = ?,
            userInternalId = ?, userId = ?,
            type = ?, verified = ?, data = ?
          WHERE _id = ?
        `, [
          auth._createdAt, auth._updatedAt, auth._permissions,
          destUserInternalId, auth.userId,  // Use remapped userInternalId
          auth.type, auth.verified ? 1 : 0, authData,
          existing[0]._id,
        ]);
      }
    } else {
      await db.execute(`
        INSERT INTO \`${tableName}\` (
          _uid, _createdAt, _updatedAt, _permissions,
          userInternalId, userId,
          type, verified, data
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        auth._uid, auth._createdAt, auth._updatedAt, auth._permissions,
        destUserInternalId, auth.userId,  // Use remapped userInternalId
        auth.type, auth.verified ? 1 : 0, authData,
      ]);
    }

    processed++;

    if (onProgress && processed % 10 === 0) {
      onProgress({
        phase: 'data',
        resource: 'authenticators',
        current: processed,
        total,
        message: `Writing authenticators ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'authenticators',
      current: total,
      total,
      message: `Completed writing ${total - skipped} authenticators (${skipped} skipped - user not found)`,
    });
  }
}

/**
 * Write documents to a collection with preserved timestamps
 *
 * When modifications are provided, applies type transformations and encryption
 * state changes to document values before writing.
 */
export async function writeDocuments(
  db: DatabaseConnection,
  tableName: string,
  documents: DocumentData[],
  columnInfo: Array<{ name: string; type: string }>,
  conflictResolution: ConflictResolution,
  encryptedAttributes?: Set<string>,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback,
  resourceName?: string,
  collectionKey?: string,
  modifications?: AttributeModificationMap
): Promise<Map<string, string>> {
  const idMap = new Map<string, string>();

  let processed = 0;
  const total = documents.length;

  // Get column names excluding system columns we handle separately
  const systemCols = ['_id', '_uid', '_createdAt', '_updatedAt', '_permissions'];
  const userCols = columnInfo
    .filter(c => !systemCols.includes(c.name))
    .map(c => c.name);

  // Calculate effective encrypted attributes based on modifications
  const effectiveEncryptedAttrs = collectionKey && modifications
    ? getEncryptedAttributeKeys(collectionKey, modifications, encryptedAttributes)
    : encryptedAttributes;

  // Helper to get value with potential transformations and re-encryption
  // DECRYPT-FIRST APPROACH: If source is encrypted, ALWAYS decrypt first,
  // then decide whether to re-encrypt or store plaintext based on user's choice
  const getSerializedValue = (colName: string, value: unknown): unknown => {
    // Check for modification FIRST - it's the source of truth for encryption state
    let mod: { original: { type: string; encrypt?: boolean; elements?: string[]; size?: number }; modified: { type: string; encrypt?: boolean; elements?: string[]; size?: number } } | undefined;
    if (collectionKey && modifications) {
      const modKey = `${collectionKey}:${colName}`;
      mod = modifications.get(modKey);
    }

    // Determine source and destination encryption state
    // MODIFICATION TAKES PRECEDENCE over database metadata (encryptedAttributes)
    // This is critical when copying between different schemas
    const isSourceEncrypted = mod
      ? Boolean(mod.original.encrypt)
      : Boolean(encryptedAttributes?.has(colName));

    const destShouldBeEncrypted = mod
      ? Boolean(mod.modified.encrypt)
      : isSourceEncrypted;  // Default: same as source

    const hasTypeChange = mod ? mod.original.type !== mod.modified.type : false;

    let workingValue = value;

    // STEP 1: If source is encrypted, ALWAYS decrypt first
    if (isSourceEncrypted && workingValue != null && cryptoConfig?.enabled) {
      // Helper to decrypt a single value
      const decryptSingleValue = (val: unknown): unknown => {
        if (val === null || val === undefined) return val;

        let encryptedString: string | null = null;

        if (typeof val === 'string') {
          encryptedString = val;
        } else if (typeof val === 'object' && !Array.isArray(val)) {
          const envelope = val as Record<string, unknown>;
          if (envelope.data && envelope.method && envelope.iv && envelope.tag && envelope.version) {
            encryptedString = JSON.stringify(val);
          }
        }

        if (encryptedString) {
          const decrypted = decrypt(encryptedString, cryptoConfig!.sourceKey);
          if (decrypted === null) {
            const preview = encryptedString.length > 80 ? encryptedString.substring(0, 80) + '...' : encryptedString;
            throw new Error(`Decryption failed for field '${colName}'. Verify source OPENSSL key is correct. Value: ${preview}`);
          }
          return decrypted;
        }
        return val;
      };

      // Handle arrays of encrypted values
      if (Array.isArray(workingValue)) {
        workingValue = workingValue.map(item => decryptSingleValue(item));
      } else {
        workingValue = decryptSingleValue(workingValue);
      }
    }

    // STEP 2: Apply type transformations (if any)
    if (hasTypeChange && mod) {
      workingValue = transformValue(
        workingValue,
        mod.original.type,
        mod.modified.type,
        { elements: mod.modified.elements, size: mod.modified.size }
      );
    }

    // STEP 3: Based on destination preference, encrypt or store plaintext
    if (destShouldBeEncrypted && workingValue != null && cryptoConfig?.enabled) {
      // Helper to encrypt a single value
      const encryptSingleValue = (val: unknown): string => {
        const stringValue = typeof val === 'string' ? val : String(val);
        return encrypt(stringValue, cryptoConfig!.destKey, cryptoConfig!.destVersion || '1');
      };

      // Handle arrays
      if (Array.isArray(workingValue)) {
        return serializeValue(workingValue.map(item => item != null ? encryptSingleValue(item) : item));
      }
      return encryptSingleValue(workingValue);
    }

    // Store as plaintext
    return serializeValue(workingValue);
  };

  for (const doc of documents) {
    // Check if document already exists
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [doc._uid]
    );

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        idMap.set(String(doc._id), String(existing[0]._id));
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        // Build UPDATE query
        const setClauses = [
          '_createdAt = ?',
          '_updatedAt = ?',
          '_permissions = ?',
          ...userCols.map(c => `\`${c}\` = ?`),
        ];

        const values = [
          doc._createdAt,
          doc._updatedAt,
          typeof doc._permissions === 'string' ? doc._permissions : JSON.stringify(doc._permissions),
          ...userCols.map(c => getSerializedValue(c, doc[c])),
          existing[0]._id,
        ];

        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses.join(', ')} WHERE _id = ?`,
          values
        );

        idMap.set(String(doc._id), String(existing[0]._id));
      }
    } else {
      // Build INSERT query
      const cols = ['_uid', '_createdAt', '_updatedAt', '_permissions', ...userCols];
      const placeholders = cols.map(() => '?').join(', ');
      const colNames = cols.map(c => `\`${c}\``).join(', ');

      const values = [
        doc._uid,
        doc._createdAt,
        doc._updatedAt,
        typeof doc._permissions === 'string' ? doc._permissions : JSON.stringify(doc._permissions),
        ...userCols.map(c => getSerializedValue(c, doc[c])),
      ];

      const result = await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );

      idMap.set(String(doc._id), String(result.insertId));
    }

    processed++;

    if (onProgress && processed % 10 === 0) {
      onProgress({
        phase: 'data',
        resource: resourceName || tableName,
        current: processed,
        total,
        message: `Writing ${resourceName || tableName} ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: resourceName || tableName,
      current: total,
      total,
      message: `Completed writing ${total} documents`,
    });
  }

  return idMap;
}

/**
 * Create a _perms table if it doesn't exist
 */
export async function createPermsTableIfNotExists(
  db: DatabaseConnection,
  tableName: string
): Promise<void> {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS \`${tableName}\` (
      \`_id\` int(11) NOT NULL AUTO_INCREMENT,
      \`_type\` varchar(12) NOT NULL,
      \`_permission\` varchar(255) NOT NULL,
      \`_document\` varchar(255) NOT NULL,
      PRIMARY KEY (\`_id\`),
      UNIQUE KEY \`_index1\` (\`_document\`,\`_type\`,\`_permission\`),
      KEY \`_index2\` (\`_permission\`,\`_type\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
}

export async function writePermissions(
  db: DatabaseConnection,
  tableName: string,
  permissions: PermissionData[],
  documentIdMap: Map<string, string>
): Promise<void> {
  if (permissions.length === 0) return;

  await createPermsTableIfNotExists(db, tableName);

  // Clear existing permissions if overwriting
  await db.execute(`DELETE FROM \`${tableName}\``);

  // Insert in batches
  for (let i = 0; i < permissions.length; i += BATCH_SIZE) {
    const batch = permissions.slice(i, i + BATCH_SIZE);

    const values: unknown[] = [];
    const placeholders: string[] = [];

    for (const perm of batch) {
      // Coerce to string for consistent Map lookup (MySQL may return number)
      const srcDocId = String(perm._document);
      const destDocId = documentIdMap.get(srcDocId) || srcDocId;
      placeholders.push('(?, ?, ?)');
      values.push(perm._type, perm._permission, destDocId);
    }

    if (placeholders.length > 0) {
      await db.execute(
        `INSERT INTO \`${tableName}\` (_type, _permission, _document) VALUES ${placeholders.join(', ')}`,
        values
      );
    }
  }
}

/**
 * Write teams to destination
 */
export async function writeTeams(
  db: DatabaseConnection,
  projectInternalId: string,
  teams: DocumentData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_teams`;
  const columns = await db.getTableColumns(tableName);

  const teamIdMap = await writeDocuments(
    db,
    tableName,
    teams,
    columns,
    conflictResolution,
    undefined,  // No encrypted attributes in system table
    undefined,  // No crypto config needed
    onProgress,
    'teams'
  );

  // Update idMapping
  for (const [srcId, destId] of teamIdMap) {
    idMapping.teams.set(srcId, destId);
  }
}

/**
 * Write memberships to destination
 */
export async function writeMemberships(
  db: DatabaseConnection,
  projectInternalId: string,
  memberships: DocumentData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_memberships`;
  const columns = await db.getTableColumns(tableName);

  // Re-encrypt secret field for each membership
  const processedMemberships = memberships.map(membership => {
    if (membership.secret) {
      return {
        ...membership,
        secret: reencryptField(membership.secret as string, cryptoConfig || null),
      };
    }
    return membership;
  });

  await writeDocuments(
    db,
    tableName,
    processedMemberships,
    columns,
    conflictResolution,
    undefined,  // Encryption handled before this call
    undefined,
    onProgress,
    'memberships'
  );
}

/**
 * Write file metadata
 */
export async function writeFileMetadata(
  db: DatabaseConnection,
  projectInternalId: string,
  bucketInternalId: string,
  destBucketInternalId: string,
  files: DocumentData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_bucket_${destBucketInternalId}`;
  const columns = await db.getTableColumns(tableName);

  // Update bucket references
  const updatedFiles = files.map(f => ({
    ...f,
    bucketInternalId: destBucketInternalId,
  }));

  const fileIdMap = await writeDocuments(
    db,
    tableName,
    updatedFiles,
    columns,
    conflictResolution,
    undefined,  // No encrypted attributes in files table
    undefined,
    onProgress,
    'files'
  );

  // Update idMapping
  for (const [srcId, destId] of fileIdMap) {
    idMapping.files.set(srcId, destId);
  }
}

/**
 * Write identities (OAuth providers) to destination
 * CRITICAL: Must remap userInternalId to destination user's internal ID
 */
export async function writeIdentities(
  db: DatabaseConnection,
  projectInternalId: string,
  identities: DocumentData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_identities`;

  // Check if table exists (might not exist if no OAuth configured)
  if (!(await db.tableExists(tableName))) {
    return;
  }

  // Remap userInternalId and re-encrypt tokens/secrets for each identity
  const remappedIdentities = identities.filter(identity => {
    const destUserInternalId = idMapping.users.get(String(identity.userInternalId));
    if (!destUserInternalId) {
      return false; // Skip if user not found
    }
    identity.userInternalId = destUserInternalId;
    // Re-encrypt providerAccessToken, providerRefreshToken, and secrets fields
    if (identity.providerAccessToken) {
      identity.providerAccessToken = reencryptField(identity.providerAccessToken as string, cryptoConfig || null);
    }
    if (identity.providerRefreshToken) {
      identity.providerRefreshToken = reencryptField(identity.providerRefreshToken as string, cryptoConfig || null);
    }
    if (identity.secrets) {
      identity.secrets = reencryptField(identity.secrets as string, cryptoConfig || null);
    }
    return true;
  });

  const columns = await db.getTableColumns(tableName);

  await writeDocuments(
    db,
    tableName,
    remappedIdentities,
    columns,
    conflictResolution,
    undefined,  // Encryption handled before this call
    undefined,
    onProgress,
    'identities'
  );
}

/**
 * Write tokens (auth/reset tokens) to destination
 * CRITICAL: Must remap userInternalId to destination user's internal ID
 */
export async function writeTokens(
  db: DatabaseConnection,
  projectInternalId: string,
  tokens: DocumentData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_tokens`;

  if (!(await db.tableExists(tableName))) {
    return;
  }

  // Remap userInternalId and re-encrypt secret for each token
  const remappedTokens = tokens.filter(token => {
    const destUserInternalId = idMapping.users.get(String(token.userInternalId));
    if (!destUserInternalId) {
      return false; // Skip if user not found
    }
    token.userInternalId = destUserInternalId;
    // Re-encrypt secret field
    if (token.secret) {
      token.secret = reencryptField(token.secret as string, cryptoConfig || null);
    }
    return true;
  });

  const columns = await db.getTableColumns(tableName);

  await writeDocuments(
    db,
    tableName,
    remappedTokens,
    columns,
    conflictResolution,
    undefined,  // Encryption handled before this call
    undefined,
    onProgress,
    'tokens'
  );
}

/**
 * Write targets (messaging targets) to destination
 * CRITICAL: Must remap userInternalId to destination user's internal ID
 */
export async function writeTargets(
  db: DatabaseConnection,
  projectInternalId: string,
  targets: DocumentData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_targets`;

  if (!(await db.tableExists(tableName))) {
    return;
  }

  // Remap userInternalId for each target
  const remappedTargets = targets.filter(target => {
    const destUserInternalId = idMapping.users.get(String(target.userInternalId));
    if (!destUserInternalId) {
      return false; // Skip if user not found
    }
    target.userInternalId = destUserInternalId;
    return true;
  });

  const columns = await db.getTableColumns(tableName);

  await writeDocuments(
    db,
    tableName,
    remappedTargets,
    columns,
    conflictResolution,
    undefined,  // No encrypted attributes in targets table
    undefined,
    onProgress,
    'targets'
  );
}

/**
 * Write challenges (MFA challenges) to destination
 * CRITICAL: Must remap userInternalId to destination user's internal ID
 */
export async function writeChallenges(
  db: DatabaseConnection,
  projectInternalId: string,
  challenges: DocumentData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_challenges`;

  if (!(await db.tableExists(tableName))) {
    return;
  }

  // Remap userInternalId and re-encrypt token/code for each challenge
  const remappedChallenges = challenges.filter(challenge => {
    const destUserInternalId = idMapping.users.get(String(challenge.userInternalId));
    if (!destUserInternalId) {
      return false; // Skip if user not found
    }
    challenge.userInternalId = destUserInternalId;
    // Re-encrypt token and code fields
    if (challenge.token) {
      challenge.token = reencryptField(challenge.token as string, cryptoConfig || null);
    }
    if (challenge.code) {
      challenge.code = reencryptField(challenge.code as string, cryptoConfig || null);
    }
    return true;
  });

  const columns = await db.getTableColumns(tableName);

  await writeDocuments(
    db,
    tableName,
    remappedChallenges,
    columns,
    conflictResolution,
    undefined,  // Encryption handled before this call
    undefined,
    onProgress,
    'challenges'
  );
}

/**
 * Serialize a value for SQL insertion
 */
function serializeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'object') {
    if (value instanceof Date) {
      return value;
    }
    return JSON.stringify(value);
  }

  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }

  return value;
}

/**
 * Execute a batch insert with transaction support
 */
export async function batchInsert(
  db: DatabaseConnection,
  tableName: string,
  columns: string[],
  rows: unknown[][]
): Promise<number[]> {
  if (rows.length === 0) {
    return [];
  }

  const insertIds: number[] = [];

  await db.transaction(async (conn: PoolConnection) => {
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);

      const placeholders = batch
        .map(() => `(${columns.map(() => '?').join(', ')})`)
        .join(', ');

      const values = batch.flat();
      const colNames = columns.map(c => `\`${c}\``).join(', ');

      const [result] = await conn.execute<import('mysql2/promise').ResultSetHeader>(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES ${placeholders}`,
        values
      );

      // Track insert IDs
      for (let j = 0; j < batch.length; j++) {
        insertIds.push(result.insertId + j);
      }
    }
  });

  return insertIds;
}

/**
 * Write functions to destination
 */
export async function writeFunctions(
  db: DatabaseConnection,
  projectInternalId: string,
  functions: FunctionData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_functions`;

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = functions.length;

  for (const func of functions) {
    // Check if function already exists
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id, _uid FROM \`${tableName}\` WHERE _uid = ?`,
      [func._uid]
    );

    // Remap installation and repository internal IDs if they exist
    let installationInternalId = func.installationInternalId;
    let repositoryInternalId = func.repositoryInternalId;

    if (installationInternalId && idMapping.installations.has(installationInternalId)) {
      installationInternalId = idMapping.installations.get(installationInternalId) || installationInternalId;
    }
    if (repositoryInternalId && idMapping.repositories.has(repositoryInternalId)) {
      repositoryInternalId = idMapping.repositories.get(repositoryInternalId) || repositoryInternalId;
    }

    const cols = [
      '_uid', '_createdAt', '_updatedAt', '_permissions',
      'name', 'enabled', 'live', 'logging', 'runtime',
      'execute', 'events', 'schedule', 'scheduleId', 'scheduleInternalId',
      'timeout', 'entrypoint', 'commands', 'version', 'specification', 'scopes',
      'deploymentId', 'deploymentInternalId', 'deploymentCreatedAt',
      'latestDeploymentId', 'latestDeploymentInternalId', 'latestDeploymentCreatedAt', 'latestDeploymentStatus',
      'installationId', 'installationInternalId', 'repositoryId', 'repositoryInternalId',
      'providerRepositoryId', 'providerBranch', 'providerRootDirectory', 'providerSilentMode', 'search'
    ];

    // NULL deployment fields - user must redeploy after transfer
    const values = sanitizeValues([
      func._uid, func._createdAt, func._updatedAt, func._permissions,
      func.name, func.enabled ? 1 : 0, func.live ? 1 : 0, func.logging ? 1 : 0, func.runtime,
      JSON.stringify(func.execute), JSON.stringify(func.events), func.schedule, func.scheduleId, func.scheduleInternalId,
      func.timeout, func.entrypoint, func.commands, func.version, func.specification, JSON.stringify(func.scopes),
      null, null, null,  // deploymentId, deploymentInternalId, deploymentCreatedAt
      null, null, null, null,  // latestDeploymentId, latestDeploymentInternalId, latestDeploymentCreatedAt, latestDeploymentStatus
      func.installationId, installationInternalId, func.repositoryId, repositoryInternalId,
      func.providerRepositoryId, func.providerBranch, func.providerRootDirectory, func.providerSilentMode ? 1 : 0, func.search
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        idMapping.functions.set(String(func._id), String(existing[0]._id));
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
        idMapping.functions.set(String(func._id), String(existing[0]._id));
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const result = await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
      idMapping.functions.set(String(func._id), String(result.insertId));
    }

    processed++;

    if (onProgress && processed % 10 === 0) {
      onProgress({
        phase: 'data',
        resource: 'functions',
        current: processed,
        total,
        message: `Writing functions ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'functions',
      current: total,
      total,
      message: `Completed writing ${total} functions`,
    });
  }
}

/**
 * Write sites to destination
 * Returns the number of sites actually written
 */
export async function writeSites(
  db: DatabaseConnection,
  projectInternalId: string,
  sites: SiteData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<number> {
  const tableName = `_${projectInternalId}_sites`;

  if (!(await db.tableExists(tableName))) {
    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'sites',
        current: 0,
        total: sites.length,
        message: `Sites table does not exist in destination - skipping ${sites.length} sites`,
      });
    }
    console.warn(`[Transfer] Sites table ${tableName} does not exist in destination`);
    return 0;
  }

  let processed = 0;
  const total = sites.length;

  for (const site of sites) {
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id, _uid FROM \`${tableName}\` WHERE _uid = ?`,
      [site._uid]
    );

    // Remap installation and repository internal IDs if they exist
    let installationInternalId = site.installationInternalId;
    let repositoryInternalId = site.repositoryInternalId;

    if (installationInternalId && idMapping.installations.has(installationInternalId)) {
      installationInternalId = idMapping.installations.get(installationInternalId) || installationInternalId;
    }
    if (repositoryInternalId && idMapping.repositories.has(repositoryInternalId)) {
      repositoryInternalId = idMapping.repositories.get(repositoryInternalId) || repositoryInternalId;
    }

    const cols = [
      '_uid', '_createdAt', '_updatedAt', '_permissions',
      'name', 'enabled', 'live', 'logging', 'framework', 'buildRuntime', 'adapter',
      'fallbackFile', 'outputDirectory', 'buildCommand', 'installCommand',
      'timeout', 'specification',
      'deploymentId', 'deploymentInternalId', 'deploymentCreatedAt',
      'deploymentScreenshotLight', 'deploymentScreenshotDark',
      'latestDeploymentId', 'latestDeploymentInternalId', 'latestDeploymentCreatedAt', 'latestDeploymentStatus',
      'installationId', 'installationInternalId', 'repositoryId', 'repositoryInternalId',
      'providerRepositoryId', 'providerBranch', 'providerRootDirectory', 'providerSilentMode', 'search'
    ];

    // NULL deployment fields - user must redeploy after transfer
    const values = sanitizeValues([
      site._uid, site._createdAt, site._updatedAt, site._permissions,
      site.name, site.enabled ? 1 : 0, site.live ? 1 : 0, site.logging ? 1 : 0, site.framework, site.buildRuntime, site.adapter,
      site.fallbackFile, site.outputDirectory, site.buildCommand, site.installCommand,
      site.timeout, site.specification,
      null, null, null,  // deploymentId, deploymentInternalId, deploymentCreatedAt
      null, null,  // deploymentScreenshotLight, deploymentScreenshotDark
      null, null, null, null,  // latestDeploymentId, latestDeploymentInternalId, latestDeploymentCreatedAt, latestDeploymentStatus
      site.installationId, installationInternalId, site.repositoryId, repositoryInternalId,
      site.providerRepositoryId, site.providerBranch, site.providerRootDirectory, site.providerSilentMode ? 1 : 0, site.search
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        idMapping.sites.set(String(site._id), String(existing[0]._id));
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
        idMapping.sites.set(String(site._id), String(existing[0]._id));
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const result = await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
      idMapping.sites.set(String(site._id), String(result.insertId));
    }

    processed++;

    if (onProgress && processed % 10 === 0) {
      onProgress({
        phase: 'data',
        resource: 'sites',
        current: processed,
        total,
        message: `Writing sites ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'sites',
      current: total,
      total,
      message: `Completed writing ${total} sites`,
    });
  }

  return processed;
}

/**
 * Write environment variables to destination
 * Note: Must remap resourceInternalId based on resourceType
 */
export async function writeVariables(
  db: DatabaseConnection,
  projectInternalId: string,
  variables: VariableData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_variables`;

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  let skipped = 0;
  const total = variables.length;

  for (const variable of variables) {
    // Remap resourceInternalId based on resourceType
    let destResourceInternalId = variable.resourceInternalId;

    if (variable.resourceInternalId) {
      if (variable.resourceType === 'function') {
        destResourceInternalId = idMapping.functions.get(variable.resourceInternalId) || variable.resourceInternalId;
      } else if (variable.resourceType === 'site') {
        destResourceInternalId = idMapping.sites.get(variable.resourceInternalId) || variable.resourceInternalId;
      }
      // 'project' type doesn't need remapping
    }

    // Re-encrypt variable value if crypto config is provided
    const variableValue = reencryptField(variable.value, cryptoConfig || null);

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [variable._uid]
    );

    const cols = ['_uid', '_createdAt', '_updatedAt', 'resourceType', 'resourceId', 'resourceInternalId', 'key', 'value', 'secret', 'search'];
    const values = sanitizeValues([
      variable._uid, variable._createdAt, variable._updatedAt,
      variable.resourceType, variable.resourceId, destResourceInternalId,
      variable.key, variableValue, variable.secret ? 1 : 0, variable.search
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;

    if (onProgress && processed % 50 === 0) {
      onProgress({
        phase: 'data',
        resource: 'variables',
        current: processed,
        total,
        message: `Writing variables ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'variables',
      current: total,
      total,
      message: `Completed writing ${total - skipped} variables (${skipped} skipped)`,
    });
  }
}

/**
 * Write platforms to console database
 * Table: _console_platforms
 */
export async function writePlatforms(
  db: DatabaseConnection,
  destProjectInternalId: string,
  destProjectId: string,
  platforms: PlatformData[],
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = '_console_platforms';

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = platforms.length;

  for (const platform of platforms) {
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [platform._uid]
    );

    const cols = ['_uid', '_createdAt', '_updatedAt', 'projectId', 'projectInternalId', 'type', 'name', 'key', 'store', 'hostname'];
    const values = sanitizeValues([
      platform._uid, platform._createdAt, platform._updatedAt,
      destProjectId, destProjectInternalId,
      platform.type, platform.name, platform.key, platform.store, platform.hostname
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'platforms',
      current: total,
      total,
      message: `Completed writing ${total} platforms`,
    });
  }
}

/**
 * Write API keys to console database
 * Table: _console_keys
 */
export async function writeKeys(
  db: DatabaseConnection,
  destProjectInternalId: string,
  destProjectId: string,
  keys: KeyData[],
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = '_console_keys';

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = keys.length;

  for (const key of keys) {
    // Re-encrypt secret if crypto config is provided
    const keySecret = reencryptField(key.secret, cryptoConfig || null);

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [key._uid]
    );

    const cols = ['_uid', '_createdAt', '_updatedAt', 'projectId', 'projectInternalId', 'name', 'scopes', 'secret', 'expire', 'accessedAt', 'sdks'];
    const values = sanitizeValues([
      key._uid, key._createdAt, key._updatedAt,
      destProjectId, destProjectInternalId,
      key.name, JSON.stringify(key.scopes), keySecret, key.expire, key.accessedAt, JSON.stringify(key.sdks)
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'keys',
      current: total,
      total,
      message: `Completed writing ${total} API keys`,
    });
  }
}

/**
 * Write dev API keys to console database
 * Table: _console_devKeys
 */
export async function writeDevKeys(
  db: DatabaseConnection,
  destProjectInternalId: string,
  destProjectId: string,
  devKeys: DevKeyData[],
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = '_console_devKeys';

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = devKeys.length;

  for (const key of devKeys) {
    // Re-encrypt secret if crypto config is provided
    const keySecret = reencryptField(key.secret, cryptoConfig || null);

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [key._uid]
    );

    const cols = ['_uid', '_createdAt', '_updatedAt', 'projectId', 'projectInternalId', 'name', 'secret', 'expire', 'accessedAt', 'sdks'];
    const values = sanitizeValues([
      key._uid, key._createdAt, key._updatedAt,
      destProjectId, destProjectInternalId,
      key.name, keySecret, key.expire, key.accessedAt, JSON.stringify(key.sdks)
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'devKeys',
      current: total,
      total,
      message: `Completed writing ${total} dev API keys`,
    });
  }
}

/**
 * Write webhooks to console database
 * Table: _console_webhooks
 */
export async function writeWebhooks(
  db: DatabaseConnection,
  destProjectInternalId: string,
  destProjectId: string,
  webhooks: WebhookData[],
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = '_console_webhooks';

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = webhooks.length;

  for (const webhook of webhooks) {
    // Re-encrypt httpPass if crypto config is provided
    const httpPass = reencryptField(webhook.httpPass, cryptoConfig || null);

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [webhook._uid]
    );

    const cols = [
      '_uid', '_createdAt', '_updatedAt', 'projectId', 'projectInternalId',
      'name', 'url', 'httpUser', 'httpPass', 'security', 'events',
      'signatureKey', 'enabled', 'logs', 'attempts'
    ];
    const values = sanitizeValues([
      webhook._uid, webhook._createdAt, webhook._updatedAt,
      destProjectId, destProjectInternalId,
      webhook.name, webhook.url, webhook.httpUser, httpPass, webhook.security ? 1 : 0, JSON.stringify(webhook.events),
      webhook.signatureKey, webhook.enabled ? 1 : 0, webhook.logs, webhook.attempts
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'webhooks',
      current: total,
      total,
      message: `Completed writing ${total} webhooks`,
    });
  }
}

/**
 * Write domain rules to console database
 * Table: _console_rules
 * Note: Remaps deploymentResourceInternalId to destination IDs for functions/sites
 */
export async function writeRules(
  db: DatabaseConnection,
  destProjectInternalId: string,
  destProjectId: string,
  rules: RuleData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = '_console_rules';

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = rules.length;

  for (const rule of rules) {
    // Remap deploymentResourceInternalId based on resource type
    let deploymentResourceInternalId = rule.deploymentResourceInternalId;
    if (deploymentResourceInternalId) {
      if (rule.deploymentResourceType === 'function') {
        deploymentResourceInternalId = idMapping.functions.get(deploymentResourceInternalId) || deploymentResourceInternalId;
      } else if (rule.deploymentResourceType === 'site') {
        deploymentResourceInternalId = idMapping.sites.get(deploymentResourceInternalId) || deploymentResourceInternalId;
      }
    }

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [rule._uid]
    );

    const cols = [
      '_uid', '_createdAt', '_updatedAt', 'projectId', 'projectInternalId',
      'domain', 'type', 'trigger', 'redirectUrl', 'redirectStatusCode',
      'deploymentResourceType', 'deploymentId', 'deploymentInternalId',
      'deploymentResourceId', 'deploymentResourceInternalId', 'deploymentVcsProviderBranch',
      'status', 'certificateId', 'search', 'owner', 'region'
    ];
    const values = sanitizeValues([
      rule._uid, rule._createdAt, rule._updatedAt,
      destProjectId, destProjectInternalId,
      rule.domain, rule.type, rule.trigger, rule.redirectUrl, rule.redirectStatusCode,
      rule.deploymentResourceType, rule.deploymentId, rule.deploymentInternalId,
      rule.deploymentResourceId, deploymentResourceInternalId, rule.deploymentVcsProviderBranch,
      rule.status, rule.certificateId, rule.search, rule.owner, rule.region
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'rules',
      current: total,
      total,
      message: `Completed writing ${total} domain rules`,
    });
  }
}

/**
 * Write VCS installations to console database
 * Table: _console_installations
 */
export async function writeInstallations(
  db: DatabaseConnection,
  destProjectInternalId: string,
  destProjectId: string,
  installations: InstallationData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = '_console_installations';

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = installations.length;

  for (const installation of installations) {
    // Re-encrypt personal access tokens if crypto config is provided
    const personalAccessToken = reencryptField(installation.personalAccessToken, cryptoConfig || null);
    const personalRefreshToken = reencryptField(installation.personalRefreshToken, cryptoConfig || null);

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [installation._uid]
    );

    const cols = [
      '_uid', '_createdAt', '_updatedAt', 'projectId', 'projectInternalId',
      'provider', 'organization', 'personal', 'providerInstallationId',
      'personalAccessToken', 'personalRefreshToken'
    ];
    const values = sanitizeValues([
      installation._uid, installation._createdAt, installation._updatedAt,
      destProjectId, destProjectInternalId,
      installation.provider, installation.organization, installation.personal ? 1 : 0, installation.providerInstallationId,
      personalAccessToken, personalRefreshToken
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        idMapping.installations.set(String(installation._id), String(existing[0]._id));
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
        idMapping.installations.set(String(installation._id), String(existing[0]._id));
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const result = await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
      idMapping.installations.set(String(installation._id), String(result.insertId));
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'installations',
      current: total,
      total,
      message: `Completed writing ${total} VCS installations`,
    });
  }
}

/**
 * Write Git repositories to console database
 * Table: _console_repositories
 */
export async function writeRepositories(
  db: DatabaseConnection,
  destProjectInternalId: string,
  destProjectId: string,
  repositories: RepositoryData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = '_console_repositories';

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = repositories.length;

  for (const repo of repositories) {
    // Remap installation internal ID
    const destInstallationInternalId = idMapping.installations.get(repo.installationInternalId) || repo.installationInternalId;

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [repo._uid]
    );

    const cols = [
      '_uid', '_createdAt', '_updatedAt',
      'installationId', 'installationInternalId', 'projectId', 'projectInternalId',
      'providerRepositoryId', 'resourceId', 'resourceInternalId', 'resourceType', 'providerPullRequestIds'
    ];
    const values = sanitizeValues([
      repo._uid, repo._createdAt, repo._updatedAt,
      repo.installationId, destInstallationInternalId, destProjectId, destProjectInternalId,
      repo.providerRepositoryId, repo.resourceId, repo.resourceInternalId, repo.resourceType,
      JSON.stringify(repo.providerPullRequestIds || [])
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        idMapping.repositories.set(String(repo._id), String(existing[0]._id));
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
        idMapping.repositories.set(String(repo._id), String(existing[0]._id));
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const result = await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
      idMapping.repositories.set(String(repo._id), String(result.insertId));
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'repositories',
      current: total,
      total,
      message: `Completed writing ${total} Git repositories`,
    });
  }
}

/**
 * Write messaging providers to destination
 */
export async function writeMessagingProviders(
  db: DatabaseConnection,
  projectInternalId: string,
  providers: MessagingProviderData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_providers`;

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = providers.length;

  for (const provider of providers) {
    // Re-encrypt credentials if crypto config is provided
    const credentials = reencryptField(provider.credentials, cryptoConfig || null);

    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [provider._uid]
    );

    const cols = [
      '_uid', '_createdAt', '_updatedAt', '_permissions',
      'name', 'provider', 'type', 'enabled', 'credentials', 'options', 'search'
    ];
    const values = sanitizeValues([
      provider._uid, provider._createdAt, provider._updatedAt, provider._permissions,
      provider.name, provider.provider, provider.type, provider.enabled ? 1 : 0,
      credentials, JSON.stringify(provider.options), provider.search
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        idMapping.providers.set(String(provider._id), String(existing[0]._id));
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
        idMapping.providers.set(String(provider._id), String(existing[0]._id));
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const result = await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
      idMapping.providers.set(String(provider._id), String(result.insertId));
    }

    processed++;
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'messagingProviders',
      current: total,
      total,
      message: `Completed writing ${total} messaging providers`,
    });
  }
}

/**
 * Update project settings in console database
 * Table: _console_projects
 * Updates OAuth providers, auth settings, services config, and ALL other project fields.
 * If project doesn't exist in destination, it will be INSERTED.
 */
export async function writeProjectSettings(
  db: DatabaseConnection,
  destProjectId: string,
  sourceSettings: ProjectSettingsData,
  cryptoConfig?: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<WriteProjectSettingsResult> {
  const tableName = '_console_projects';
  const warnings: string[] = [];

  if (!(await db.tableExists(tableName))) {
    return {
      success: false,
      action: 'skipped',
      warnings: ['_console_projects table does not exist'],
      verification: {
        oAuth: { written: false, encrypted: false, decryptable: false },
        smtp: { written: false, encrypted: false, decryptable: false },
      },
    };
  }

  // Check if project exists
  const existing = await db.query<RowDataPacket[]>(
    `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
    [destProjectId]
  );

  // CRITICAL: oAuthProviders and smtp columns are ALWAYS encrypted at the database level
  // (filter: ['json', 'encrypt']). The ENTIRE JSON blob MUST be encrypted.
  // If we write plain JSON, Appwrite cannot read it back and OAuth/SMTP will appear disabled.
  // The source data was decrypted in readProjectSettings, so we have plain JSON here.
  // Now we MUST encrypt with the destination key.

  // Transform nested oAuthProviders back to flat keys before writing
  // Appwrite stores: { "googleAppid": "x", "googleSecret": "y", "googleEnabled": true }
  // NOT: { "google": { appId: "x", secret: "y", enabled: true } }
  const flatOAuthProviders = transformOAuthProvidersToFlat(sourceSettings.oAuthProviders || {});
  const oAuthJson = JSON.stringify(flatOAuthProviders);
  const smtpJson = JSON.stringify(sourceSettings.smtp || {});

  let oAuthProvidersToWrite: string;
  let smtpToWrite: string;

  // Check if we have a destination key - this is REQUIRED for OAuth/SMTP to work
  const destKey = cryptoConfig?.destKey;

  if (destKey) {
    // Encrypt with destination key
    oAuthProvidersToWrite = encrypt(oAuthJson, destKey, cryptoConfig?.destVersion || '1');
    smtpToWrite = encrypt(smtpJson, destKey, cryptoConfig?.destVersion || '1');
  } else {
    // NO DESTINATION KEY - This is a critical problem!
    // Writing plain JSON to encrypted columns will cause Appwrite to fail reading them
    const oAuthProviderCount = Object.keys(sourceSettings.oAuthProviders || {}).length;

    if (oAuthProviderCount > 0) {
      warnings.push(`CRITICAL: No destination OPENSSL key - ${oAuthProviderCount} OAuth provider(s) will NOT work!`);
    }
    if (Object.keys(sourceSettings.smtp || {}).length > 0) {
      warnings.push('CRITICAL: No destination OPENSSL key - SMTP settings will NOT work!');
    }

    // Last resort: write plain JSON (will likely break)
    oAuthProvidersToWrite = oAuthJson;
    smtpToWrite = smtpJson;
  }

  // Prepare all field values for INSERT or UPDATE
  // These fields are written regardless of INSERT or UPDATE
  const servicesJson = JSON.stringify(sourceSettings.services || {});
  const apisJson = JSON.stringify(sourceSettings.apis || {});
  const authsJson = JSON.stringify(sourceSettings.auths || {});
  const templatesJson = JSON.stringify(sourceSettings.templates || {});

  if (existing.length === 0) {
    // Project doesn't exist in destination - INSERT it with ALL fields
    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'projectSettings',
        current: 0,
        total: 1,
        message: 'Project not found in destination - creating new project entry',
      });
    }

    // INSERT new project row with all fields from source
    // Note: We use destProjectId as the _uid (which may differ from source's _uid)
    // teamId and teamInternalId are preserved from source since teams should be transferred first
    await db.execute(`
      INSERT INTO \`${tableName}\` (
        _uid, _createdAt, _updatedAt,
        name, teamId, teamInternalId, region, description, logo, url, version,
        legalName, legalCountry, legalState, legalCity, legalAddress, legalTaxId,
        services, apis, auths, oAuthProviders, smtp, templates,
        \`database\`, accessedAt, search
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, sanitizeValues([
      destProjectId,
      sourceSettings._createdAt,
      sourceSettings._updatedAt,
      sourceSettings.name,
      sourceSettings.teamId,
      sourceSettings.teamInternalId,
      sourceSettings.region,
      sourceSettings.description,
      sourceSettings.logo,
      sourceSettings.url,
      sourceSettings.version,
      sourceSettings.legalName,
      sourceSettings.legalCountry,
      sourceSettings.legalState,
      sourceSettings.legalCity,
      sourceSettings.legalAddress,
      sourceSettings.legalTaxId,
      servicesJson,
      apisJson,
      authsJson,
      oAuthProvidersToWrite,
      smtpToWrite,
      templatesJson,
      sourceSettings.database,
      sourceSettings.accessedAt,
      sourceSettings.search,
    ]));

    // Comprehensive verification: Confirm the INSERT worked and data is decryptable
    const verifyInsert = await db.query<RowDataPacket[]>(
      `SELECT oAuthProviders, smtp FROM \`${tableName}\` WHERE _uid = ?`,
      [destProjectId]
    );

    // Count source OAuth providers for comparison
    const sourceOAuthCount = Object.values(sourceSettings.oAuthProviders || {})
      .filter(p => p?.enabled).length;

    let oAuthVerification: EncryptedFieldVerification = { written: false, encrypted: false, decryptable: false };
    let smtpVerification: EncryptedFieldVerification = { written: false, encrypted: false, decryptable: false };

    if (verifyInsert.length > 0) {
      // Verify OAuth
      const oAuthResult = verifyEncryptedField(verifyInsert[0].oAuthProviders, destKey, 'oAuth');
      oAuthVerification = oAuthResult.result;
      if (oAuthResult.warning) {
        warnings.push(oAuthResult.warning);
      } else if (oAuthVerification.providerCount !== undefined && oAuthVerification.providerCount !== sourceOAuthCount) {
        warnings.push(`OAuth provider count mismatch: source=${sourceOAuthCount}, destination=${oAuthVerification.providerCount}`);
      }

      // Verify SMTP
      const smtpResult = verifyEncryptedField(verifyInsert[0].smtp, destKey, 'smtp');
      smtpVerification = smtpResult.result;
      if (smtpResult.warning) {
        warnings.push(smtpResult.warning);
      }
    } else {
      warnings.push('ERROR: Could not verify project was inserted - row not found');
    }

    if (onProgress) {
      const oAuthStatus = oAuthVerification.decryptable ? 'verified' : (oAuthVerification.encrypted ? 'encrypted' : 'unverified');
      onProgress({
        phase: 'data',
        resource: 'projectSettings',
        current: 1,
        total: 1,
        message: `Inserted project with ${sourceOAuthCount} OAuth provider(s) [${oAuthStatus}]`,
      });
    }

    return {
      success: true,
      action: 'inserted',
      warnings,
      verification: { oAuth: oAuthVerification, smtp: smtpVerification },
    };
  }

  // Project exists - UPDATE with ALL fields (not just 6)
  await db.execute(`
    UPDATE \`${tableName}\`
    SET
      _updatedAt = ?,
      name = ?,
      description = ?,
      logo = ?,
      url = ?,
      version = ?,
      legalName = ?,
      legalCountry = ?,
      legalState = ?,
      legalCity = ?,
      legalAddress = ?,
      legalTaxId = ?,
      services = ?,
      apis = ?,
      auths = ?,
      oAuthProviders = ?,
      smtp = ?,
      templates = ?,
      accessedAt = ?,
      search = ?
    WHERE _uid = ?
  `, sanitizeValues([
    sourceSettings._updatedAt,
    sourceSettings.name,
    sourceSettings.description,
    sourceSettings.logo,
    sourceSettings.url,
    sourceSettings.version,
    sourceSettings.legalName,
    sourceSettings.legalCountry,
    sourceSettings.legalState,
    sourceSettings.legalCity,
    sourceSettings.legalAddress,
    sourceSettings.legalTaxId,
    servicesJson,
    apisJson,
    authsJson,
    oAuthProvidersToWrite,
    smtpToWrite,
    templatesJson,
    sourceSettings.accessedAt,
    sourceSettings.search,
    destProjectId,
  ]));

  // Comprehensive verification: Confirm the UPDATE worked and data is decryptable
  const verifyRows = await db.query<RowDataPacket[]>(
    `SELECT oAuthProviders, smtp FROM \`${tableName}\` WHERE _uid = ?`,
    [destProjectId]
  );

  // Count source OAuth providers for comparison
  const sourceOAuthCount = Object.values(sourceSettings.oAuthProviders || {})
    .filter(p => p?.enabled).length;

  let oAuthVerification: EncryptedFieldVerification = { written: false, encrypted: false, decryptable: false };
  let smtpVerification: EncryptedFieldVerification = { written: false, encrypted: false, decryptable: false };

  if (verifyRows.length > 0) {
    // Verify OAuth
    const oAuthResult = verifyEncryptedField(verifyRows[0].oAuthProviders, destKey, 'oAuth');
    oAuthVerification = oAuthResult.result;
    if (oAuthResult.warning) {
      warnings.push(oAuthResult.warning);
    } else if (oAuthVerification.providerCount !== undefined && oAuthVerification.providerCount !== sourceOAuthCount) {
      warnings.push(`OAuth provider count mismatch: source=${sourceOAuthCount}, destination=${oAuthVerification.providerCount}`);
    }

    // Verify SMTP
    const smtpResult = verifyEncryptedField(verifyRows[0].smtp, destKey, 'smtp');
    smtpVerification = smtpResult.result;
    if (smtpResult.warning) {
      warnings.push(smtpResult.warning);
    }
  } else {
    warnings.push('ERROR: Could not verify project settings were updated - row not found');
  }

  if (onProgress) {
    const oAuthStatus = oAuthVerification.decryptable ? 'verified' : (oAuthVerification.encrypted ? 'encrypted' : 'unverified');
    onProgress({
      phase: 'data',
      resource: 'projectSettings',
      current: 1,
      total: 1,
      message: `Updated project with ${sourceOAuthCount} OAuth provider(s) [${oAuthStatus}]`,
    });
  }

  return {
    success: true,
    action: 'updated',
    warnings,
    verification: { oAuth: oAuthVerification, smtp: smtpVerification },
  };
}

/**
 * Write stats (usage statistics) to destination
 * Table: _${projectInternalId}_stats
 */
export async function writeStats(
  db: DatabaseConnection,
  projectInternalId: string,
  stats: StatsData[],
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_stats`;

  if (!(await db.tableExists(tableName))) {
    return;
  }

  let processed = 0;
  const total = stats.length;

  for (const stat of stats) {
    // Check if stat already exists by _uid
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [stat._uid]
    );

    const cols = ['_uid', '_createdAt', '_updatedAt', 'metric', 'region', 'value', 'time', 'period'];
    const values = sanitizeValues([
      stat._uid,
      stat._createdAt,
      stat._updatedAt,
      stat.metric,
      stat.region,
      stat.value,
      stat.time,
      stat.period
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;

    if (onProgress && processed % 100 === 0) {
      onProgress({
        phase: 'data',
        resource: 'stats',
        current: processed,
        total,
        message: `Writing stats ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'stats',
      current: total,
      total,
      message: `Completed writing ${total} stats`,
    });
  }
}

/**
 * Write schedules to destination
 * Table: _console_schedules
 * Remaps resourceInternalId for functions
 */
export async function writeSchedules(
  db: DatabaseConnection,
  destProjectId: string,
  schedules: ScheduleData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  cryptoConfig: CryptoConfig | null,
  onProgress?: ProgressCallback
): Promise<number> {
  const tableName = '_console_schedules';

  if (!(await db.tableExists(tableName))) {
    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'schedules',
        current: 0,
        total: schedules.length,
        message: `Schedules table does not exist in destination - skipping ${schedules.length} schedules`,
      });
    }
    console.warn(`[Transfer] Schedules table ${tableName} does not exist in destination`);
    return 0;
  }

  let processed = 0;
  const total = schedules.length;

  for (const schedule of schedules) {
    // Remap resourceInternalId based on type
    let resourceInternalId = schedule.resourceInternalId;
    if (resourceInternalId) {
      if (schedule.resourceType === 'function') {
        resourceInternalId = idMapping.functions.get(resourceInternalId) || resourceInternalId;
      }
      // Messages don't have internal IDs mapped currently
    }

    // Re-encrypt data field if crypto is enabled
    let data = schedule.data;
    if (cryptoConfig?.enabled && data) {
      data = reencryptField(data, cryptoConfig) || data;
    }

    // Check if schedule already exists by _uid
    const existing = await db.query<RowDataPacket[]>(
      `SELECT _id FROM \`${tableName}\` WHERE _uid = ?`,
      [schedule._uid]
    );

    const cols = [
      '_uid', '_createdAt', '_updatedAt', 'resourceType', 'resourceInternalId',
      'resourceId', 'resourceUpdatedAt', 'projectId', 'schedule', 'data', 'active', 'region'
    ];
    const values = sanitizeValues([
      schedule._uid,
      schedule._createdAt,
      schedule._updatedAt,
      schedule.resourceType,
      resourceInternalId,
      schedule.resourceId,
      schedule.resourceUpdatedAt,
      destProjectId,
      schedule.schedule,
      data,
      schedule.active,
      schedule.region
    ]);

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        processed++;
        continue;
      }

      if (conflictResolution === 'overwrite') {
        const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
        await db.execute(
          `UPDATE \`${tableName}\` SET ${setClauses} WHERE _id = ?`,
          [...values, existing[0]._id]
        );
      }
    } else {
      const colNames = cols.map(c => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await db.execute(
        `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${placeholders})`,
        values
      );
    }

    processed++;

    if (onProgress && processed % 10 === 0) {
      onProgress({
        phase: 'data',
        resource: 'schedules',
        current: processed,
        total,
        message: `Writing schedules ${processed}/${total}`,
      });
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'schedules',
      current: total,
      total,
      message: `Completed writing ${processed} schedules`,
    });
  }

  return processed;
}
