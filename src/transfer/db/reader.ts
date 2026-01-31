/**
 * Database Reader
 *
 * Reads data from source Appwrite database including sensitive fields
 * that cannot be accessed via the API (passwords, TOTP, OAuth tokens, etc.)
 */

import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseConnection } from './connection.js';
import type {
  UserData,
  SessionData,
  DocumentData,
  PermissionData,
  ProgressCallback,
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
  IdentityData,
  TokenData,
  TargetData,
  ChallengeData,
  StatsData,
  ScheduleData,
} from '../types.js';
import { isEncryptedValue, decrypt } from '../crypto.js';

const BATCH_SIZE = 100;

// Base columns present in both Appwrite 1.7.4 and 1.8.1
const BASE_USER_COLUMNS = [
  '_id', '_uid', '_createdAt', '_updatedAt', '_permissions',
  'name', 'email', 'phone', 'status', 'labels',
  'password', 'hash', 'hashOptions', 'passwordUpdate', 'passwordHistory',
  'registration', 'emailVerification', 'phoneVerification',
  'mfa', 'mfaRecoveryCodes', 'prefs', 'accessedAt', 'search'
];

// Columns only present in Appwrite 1.8.1
const V181_ONLY_COLUMNS = [
  'emailCanonical', 'emailIsFree', 'emailIsDisposable',
  'emailIsCorporate', 'emailIsCanonical'
];

/**
 * Known OAuth provider names from Appwrite config
 * Source: reversion/1.7.4/app/config/oAuthProviders.php
 *
 * Appwrite stores oAuthProviders as flat keys in the database:
 *   { "googleAppid": "x", "googleSecret": "y", "googleEnabled": true }
 * NOT as nested objects:
 *   { "google": { appId: "x", secret: "y", enabled: true } }
 */
const OAUTH_PROVIDERS = [
  'amazon', 'apple', 'auth0', 'authentik', 'autodesk', 'bitbucket', 'bitly',
  'box', 'dailymotion', 'discord', 'disqus', 'dropbox', 'etsy', 'facebook',
  'figma', 'github', 'gitlab', 'google', 'linkedin', 'microsoft', 'notion',
  'oidc', 'okta', 'paypal', 'paypalSandbox', 'podio', 'salesforce', 'slack',
  'spotify', 'stripe', 'tradeshift', 'tradeshiftBox', 'twitch', 'wordpress',
  'yahoo', 'yammer', 'yandex', 'zoho', 'zoom', 'mock'
];

/**
 * Transform flat oAuthProviders keys to nested format
 *
 * Appwrite stores OAuth credentials as flat keys in the database:
 *   Input:  { "googleAppid": "x", "googleSecret": "y", "googleEnabled": true }
 *   Output: { "google": { appId: "x", secret: "y", enabled: true } }
 *
 * This transformation allows our code to work with a consistent nested structure.
 */
function transformOAuthProvidersToNested(
  flat: Record<string, unknown>
): Record<string, { enabled: boolean; appId: string; secret: string }> {
  const result: Record<string, { enabled: boolean; appId: string; secret: string }> = {};

  for (const provider of OAUTH_PROVIDERS) {
    const appId = flat[`${provider}Appid`];
    const secret = flat[`${provider}Secret`];
    const enabled = flat[`${provider}Enabled`];

    // Only include if at least one field is set (provider is configured)
    if (appId !== undefined || secret !== undefined || enabled !== undefined) {
      result[provider] = {
        appId: typeof appId === 'string' ? appId : '',
        secret: typeof secret === 'string' ? secret : '',
        enabled: enabled === true,
      };
    }
  }

  return result;
}

/**
 * Get user columns based on Appwrite version
 */
function getUserColumns(version: AppwriteVersion): string[] {
  if (version === '1.8.1') {
    return [...BASE_USER_COLUMNS, ...V181_ONLY_COLUMNS];
  }
  return BASE_USER_COLUMNS;
}

/**
 * Read all users from a project with all sensitive fields
 */
export async function readUsers(
  db: DatabaseConnection,
  projectInternalId: string,
  version: AppwriteVersion = '1.7.4',
  onProgress?: ProgressCallback
): Promise<UserData[]> {
  const tableName = `_${projectInternalId}_users`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const users: UserData[] = [];
  let offset = 0;

  // Get columns based on version
  const columns = getUserColumns(version);
  const columnList = columns.map(c => `\`${c}\``).join(', ');

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT ${columnList}
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      const user: UserData = {
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        _permissions: row._permissions,
        name: row.name,
        email: row.email,
        phone: row.phone,
        status: Boolean(row.status),
        labels: parseJsonArray(row.labels),
        password: row.password,
        hash: row.hash || 'argon2',
        hashOptions: parseJson(row.hashOptions) || {},
        passwordUpdate: row.passwordUpdate,
        passwordHistory: parseJsonArray(row.passwordHistory),
        registration: row.registration,
        emailVerification: Boolean(row.emailVerification),
        phoneVerification: Boolean(row.phoneVerification),
        mfa: Boolean(row.mfa),
        mfaRecoveryCodes: parseJsonArray(row.mfaRecoveryCodes),
        prefs: parseJson(row.prefs) || {},
        accessedAt: row.accessedAt,
        search: row.search,
      };

      // Add 1.8.1-only columns if present
      if (version === '1.8.1') {
        user.emailCanonical = row.emailCanonical;
        user.emailIsFree = row.emailIsFree != null ? Boolean(row.emailIsFree) : undefined;
        user.emailIsDisposable = row.emailIsDisposable != null ? Boolean(row.emailIsDisposable) : undefined;
        user.emailIsCorporate = row.emailIsCorporate != null ? Boolean(row.emailIsCorporate) : undefined;
        user.emailIsCanonical = row.emailIsCanonical != null ? Boolean(row.emailIsCanonical) : undefined;
      }

      users.push(user);
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'users',
        current: Math.min(offset, total),
        total,
        message: `Reading users ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return users;
}

/**
 * Read user permissions
 */
export async function readUserPermissions(
  db: DatabaseConnection,
  projectInternalId: string
): Promise<PermissionData[]> {
  const tableName = `_${projectInternalId}_users_perms`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT _id, _type, _permission, _document
    FROM \`${tableName}\`
    ORDER BY _id
  `);

  return rows.map(row => ({
    _id: row._id,
    _type: row._type,
    _permission: row._permission,
    _document: row._document,
  }));
}

/**
 * Read all sessions from a project
 */
export async function readSessions(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<SessionData[]> {
  const tableName = `_${projectInternalId}_sessions`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const sessions: SessionData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT
        _id,
        _uid,
        _createdAt,
        _updatedAt,
        userInternalId,
        userId,
        provider,
        providerUid,
        providerAccessToken,
        providerAccessTokenExpiry,
        providerRefreshToken,
        secret,
        expire,
        factors,
        countryCode
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      sessions.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        userInternalId: row.userInternalId,
        userId: row.userId,
        provider: row.provider,
        providerUid: row.providerUid,
        providerAccessToken: row.providerAccessToken,
        providerAccessTokenExpiry: row.providerAccessTokenExpiry,
        providerRefreshToken: row.providerRefreshToken,
        secret: row.secret,
        expire: row.expire,
        factors: parseJsonArray(row.factors),
        countryCode: row.countryCode || '',
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'sessions',
        current: Math.min(offset, total),
        total,
        message: `Reading sessions ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return sessions;
}

/**
 * Read authenticators (TOTP/MFA data) from a project
 */
export async function readAuthenticators(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<AuthenticatorData[]> {
  const tableName = `_${projectInternalId}_authenticators`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const authenticators: AuthenticatorData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT
        _id,
        _uid,
        _createdAt,
        _updatedAt,
        _permissions,
        userInternalId,
        userId,
        type,
        verified,
        data
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      authenticators.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        _permissions: row._permissions,
        userInternalId: row.userInternalId,
        userId: row.userId,
        type: row.type,
        verified: Boolean(row.verified),
        data: row.data, // JSON+encrypted - keep as-is
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'authenticators',
        current: Math.min(offset, total),
        total,
        message: `Reading authenticators ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return authenticators;
}

/**
 * Read tokens from a project
 */
export async function readTokens(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'tokens', onProgress);
}

/**
 * Read identities (OAuth providers) from a project
 */
export async function readIdentities(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'identities', onProgress);
}

/**
 * Read targets (push notification) from a project
 */
export async function readTargets(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'targets', onProgress);
}

/**
 * Read challenges (MFA challenges) from a project
 */
export async function readChallenges(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'challenges', onProgress);
}

/**
 * Read teams from a project
 */
export async function readTeams(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'teams', onProgress);
}

/**
 * Read memberships from a project
 */
export async function readMemberships(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'memberships', onProgress);
}

/**
 * Read documents from a user-created collection
 * Table pattern: _{projectInternalId}_database_{databaseInternalId}_collection_{collectionInternalId}
 */
export async function readDocuments(
  db: DatabaseConnection,
  projectInternalId: string,
  databaseInternalId: string,
  collectionInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  const tableName = `_${projectInternalId}_database_${databaseInternalId}_collection_${collectionInternalId}`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const documents: DocumentData[] = [];
  let offset = 0;

  // Get all columns for this table
  const columns = await db.getTableColumns(tableName);
  const columnNames = columns.map(c => `\`${c.name}\``).join(', ');

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT ${columnNames}
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      const doc: DocumentData = {
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        _permissions: row._permissions,
      };

      // Add all other columns
      for (const col of columns) {
        if (!['_id', '_uid', '_createdAt', '_updatedAt', '_permissions'].includes(col.name)) {
          doc[col.name] = parseJsonIfNeeded(row[col.name], col.type);
        }
      }

      documents.push(doc);
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: `documents:${collectionInternalId}`,
        current: Math.min(offset, total),
        total,
        message: `Reading collection ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return documents;
}

/**
 * Read document permissions from a collection
 * Table pattern: _{projectInternalId}_database_{databaseInternalId}_collection_{collectionInternalId}_perms
 */
export async function readDocumentPermissions(
  db: DatabaseConnection,
  projectInternalId: string,
  databaseInternalId: string,
  collectionInternalId: string
): Promise<PermissionData[]> {
  const tableName = `_${projectInternalId}_database_${databaseInternalId}_collection_${collectionInternalId}_perms`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT _id, _type, _permission, _document
    FROM \`${tableName}\`
    ORDER BY _id
  `);

  return rows.map(row => ({
    _id: row._id,
    _type: row._type,
    _permission: row._permission,
    _document: row._document,
  }));
}

/**
 * Read all permissions from a generic _perms table
 * Works with any permission table (users_perms, sessions_perms, teams_perms, bucket_*_perms, etc.)
 */
export async function readGenericPermissions(
  db: DatabaseConnection,
  tableName: string
): Promise<PermissionData[]> {
  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT _id, _type, _permission, _document
    FROM \`${tableName}\`
    ORDER BY _id
  `);

  return rows.map(row => ({
    _id: row._id,
    _type: row._type,
    _permission: row._permission,
    _document: row._document,
  }));
}

/**
 * Read file metadata from a bucket
 */
export async function readFiles(
  db: DatabaseConnection,
  projectInternalId: string,
  bucketInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  const tableName = `_${projectInternalId}_bucket_${bucketInternalId}`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  return readGenericTable(db, tableName, 'files', onProgress);
}

/**
 * Read function definitions with typed data
 */
export async function readFunctions(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<FunctionData[]> {
  const tableName = `_${projectInternalId}_functions`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const functions: FunctionData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      functions.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        _permissions: row._permissions || '[]',
        name: row.name,
        enabled: Boolean(row.enabled),
        live: Boolean(row.live),
        logging: Boolean(row.logging),
        runtime: row.runtime || '',
        execute: parseJsonArray(row.execute),
        events: parseJsonArray(row.events),
        schedule: row.schedule,
        scheduleId: row.scheduleId,
        scheduleInternalId: row.scheduleInternalId,
        timeout: row.timeout,
        entrypoint: row.entrypoint,
        commands: row.commands,
        version: row.version || 'v5',
        specification: row.specification,
        scopes: parseJsonArray(row.scopes),
        deploymentId: row.deploymentId,
        deploymentInternalId: row.deploymentInternalId,
        deploymentCreatedAt: row.deploymentCreatedAt,
        latestDeploymentId: row.latestDeploymentId,
        latestDeploymentInternalId: row.latestDeploymentInternalId,
        latestDeploymentCreatedAt: row.latestDeploymentCreatedAt,
        latestDeploymentStatus: row.latestDeploymentStatus,
        installationId: row.installationId,
        installationInternalId: row.installationInternalId,
        repositoryId: row.repositoryId,
        repositoryInternalId: row.repositoryInternalId,
        providerRepositoryId: row.providerRepositoryId,
        providerBranch: row.providerBranch,
        providerRootDirectory: row.providerRootDirectory,
        providerSilentMode: Boolean(row.providerSilentMode),
        search: row.search,
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'functions',
        current: Math.min(offset, total),
        total,
        message: `Reading functions ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return functions;
}

/**
 * Read site definitions with typed data
 */
export async function readSites(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<SiteData[]> {
  const tableName = `_${projectInternalId}_sites`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const sites: SiteData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      sites.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        _permissions: row._permissions || '[]',
        name: row.name,
        enabled: Boolean(row.enabled),
        live: Boolean(row.live),
        logging: Boolean(row.logging),
        framework: row.framework,
        buildRuntime: row.buildRuntime || '',
        adapter: row.adapter ?? '',
        fallbackFile: row.fallbackFile,
        outputDirectory: row.outputDirectory,
        buildCommand: row.buildCommand,
        installCommand: row.installCommand,
        timeout: row.timeout,
        specification: row.specification,
        deploymentId: row.deploymentId,
        deploymentInternalId: row.deploymentInternalId,
        deploymentCreatedAt: row.deploymentCreatedAt,
        deploymentScreenshotLight: row.deploymentScreenshotLight,
        deploymentScreenshotDark: row.deploymentScreenshotDark,
        latestDeploymentId: row.latestDeploymentId,
        latestDeploymentInternalId: row.latestDeploymentInternalId,
        latestDeploymentCreatedAt: row.latestDeploymentCreatedAt,
        latestDeploymentStatus: row.latestDeploymentStatus,
        installationId: row.installationId,
        installationInternalId: row.installationInternalId,
        repositoryId: row.repositoryId,
        repositoryInternalId: row.repositoryInternalId,
        providerRepositoryId: row.providerRepositoryId,
        providerBranch: row.providerBranch,
        providerRootDirectory: row.providerRootDirectory,
        providerSilentMode: Boolean(row.providerSilentMode),
        search: row.search,
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'sites',
        current: Math.min(offset, total),
        total,
        message: `Reading sites ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return sites;
}

/**
 * Read environment variables
 */
export async function readVariables(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<VariableData[]> {
  const tableName = `_${projectInternalId}_variables`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const variables: VariableData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      variables.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        resourceInternalId: row.resourceInternalId,
        key: row.key,
        value: row.value, // Encrypted - keep as-is
        secret: Boolean(row.secret),
        search: row.search,
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'variables',
        current: Math.min(offset, total),
        total,
        message: `Reading variables ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return variables;
}

/**
 * Read function deployments
 */
export async function readDeployments(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'deployments', onProgress);
}

/**
 * Read function builds
 */
export async function readBuilds(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'builds', onProgress);
}

/**
 * Read function executions
 */
export async function readExecutions(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'executions', onProgress);
}

/**
 * Read messaging providers
 */
export async function readMessagingProviders(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<MessagingProviderData[]> {
  const tableName = `_${projectInternalId}_providers`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const providers: MessagingProviderData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      providers.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        _permissions: row._permissions || '[]',
        name: row.name,
        provider: row.provider,
        type: row.type,
        enabled: Boolean(row.enabled),
        credentials: row.credentials, // Encrypted JSON - keep as-is
        options: parseJson(row.options) || {},
        search: row.search || '',
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'messagingProviders',
        current: Math.min(offset, total),
        total,
        message: `Reading messaging providers ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return providers;
}

/**
 * Read platforms from console database
 * Table: _console_platforms
 */
export async function readPlatforms(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<PlatformData[]> {
  const tableName = '_console_platforms';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE projectInternalId = ?
    ORDER BY _id
  `, [projectInternalId]);

  const platforms: PlatformData[] = rows.map(row => ({
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    projectId: row.projectId,
    projectInternalId: row.projectInternalId,
    type: row.type,
    name: row.name,
    key: row.key,
    store: row.store,
    hostname: row.hostname,
  }));

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'platforms',
      current: platforms.length,
      total: platforms.length,
      message: `Read ${platforms.length} platforms`,
    });
  }

  return platforms;
}

/**
 * Read API keys from console database
 * Table: _console_keys
 */
export async function readKeys(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<KeyData[]> {
  const tableName = '_console_keys';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE projectInternalId = ?
    ORDER BY _id
  `, [projectInternalId]);

  const keys: KeyData[] = rows.map(row => ({
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    projectId: row.projectId,
    projectInternalId: row.projectInternalId,
    name: row.name,
    scopes: parseJsonArray(row.scopes),
    secret: row.secret, // Encrypted - keep as-is
    expire: row.expire,
    accessedAt: row.accessedAt,
    sdks: parseJsonArray(row.sdks),
  }));

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'keys',
      current: keys.length,
      total: keys.length,
      message: `Read ${keys.length} API keys`,
    });
  }

  return keys;
}

/**
 * Read dev API keys from console database
 * Table: _console_devKeys
 */
export async function readDevKeys(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<DevKeyData[]> {
  const tableName = '_console_devKeys';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE projectInternalId = ?
    ORDER BY _id
  `, [projectInternalId]);

  const devKeys: DevKeyData[] = rows.map(row => ({
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    projectId: row.projectId,
    projectInternalId: row.projectInternalId,
    name: row.name,
    secret: row.secret, // Encrypted - keep as-is
    expire: row.expire,
    accessedAt: row.accessedAt,
    sdks: parseJsonArray(row.sdks),
  }));

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'devKeys',
      current: devKeys.length,
      total: devKeys.length,
      message: `Read ${devKeys.length} dev API keys`,
    });
  }

  return devKeys;
}

/**
 * Read webhooks from console database
 * Table: _console_webhooks
 */
export async function readWebhooks(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<WebhookData[]> {
  const tableName = '_console_webhooks';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE projectInternalId = ?
    ORDER BY _id
  `, [projectInternalId]);

  const webhooks: WebhookData[] = rows.map(row => ({
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    projectId: row.projectId,
    projectInternalId: row.projectInternalId,
    name: row.name,
    url: row.url,
    httpUser: row.httpUser,
    httpPass: row.httpPass, // Encrypted - keep as-is
    security: Boolean(row.security),
    events: parseJsonArray(row.events),
    signatureKey: row.signatureKey,
    enabled: Boolean(row.enabled),
    logs: row.logs || '',
    attempts: row.attempts || 0,
  }));

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'webhooks',
      current: webhooks.length,
      total: webhooks.length,
      message: `Read ${webhooks.length} webhooks`,
    });
  }

  return webhooks;
}

/**
 * Read domain rules from console database
 * Table: _console_rules
 */
export async function readRules(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<RuleData[]> {
  const tableName = '_console_rules';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE projectInternalId = ?
    ORDER BY _id
  `, [projectInternalId]);

  const rules: RuleData[] = rows.map(row => ({
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    projectId: row.projectId,
    projectInternalId: row.projectInternalId,
    domain: row.domain,
    type: row.type,
    trigger: row.trigger,
    redirectUrl: row.redirectUrl,
    redirectStatusCode: row.redirectStatusCode,
    deploymentResourceType: row.deploymentResourceType,
    deploymentId: row.deploymentId,
    deploymentInternalId: row.deploymentInternalId,
    deploymentResourceId: row.deploymentResourceId,
    deploymentResourceInternalId: row.deploymentResourceInternalId,
    deploymentVcsProviderBranch: row.deploymentVcsProviderBranch,
    status: row.status,
    certificateId: row.certificateId,
    search: row.search,
    owner: row.owner,
    region: row.region,
  }));

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'rules',
      current: rules.length,
      total: rules.length,
      message: `Read ${rules.length} domain rules`,
    });
  }

  return rules;
}

/**
 * Read VCS installations from console database
 * Table: _console_installations
 */
export async function readInstallations(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<InstallationData[]> {
  const tableName = '_console_installations';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE projectInternalId = ?
    ORDER BY _id
  `, [projectInternalId]);

  const installations: InstallationData[] = rows.map(row => ({
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    projectId: row.projectId,
    projectInternalId: row.projectInternalId,
    provider: row.provider,
    organization: row.organization,
    personal: Boolean(row.personal),
    providerInstallationId: row.providerInstallationId,
    personalAccessToken: row.personalAccessToken,     // Encrypted - kept as-is for re-encryption
    personalRefreshToken: row.personalRefreshToken,   // Encrypted - kept as-is for re-encryption
  }));

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'installations',
      current: installations.length,
      total: installations.length,
      message: `Read ${installations.length} VCS installations`,
    });
  }

  return installations;
}

/**
 * Read Git repositories from console database
 * Table: _console_repositories
 */
export async function readRepositories(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<RepositoryData[]> {
  const tableName = '_console_repositories';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE projectInternalId = ?
    ORDER BY _id
  `, [projectInternalId]);

  const repositories: RepositoryData[] = rows.map(row => ({
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    installationId: row.installationId,
    installationInternalId: row.installationInternalId,
    projectId: row.projectId,
    projectInternalId: row.projectInternalId,
    providerRepositoryId: row.providerRepositoryId,
    resourceId: row.resourceId,
    resourceInternalId: row.resourceInternalId,
    resourceType: row.resourceType,
    providerPullRequestIds: parseJsonArray(row.providerPullRequestIds),
  }));

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'repositories',
      current: repositories.length,
      total: repositories.length,
      message: `Read ${repositories.length} Git repositories`,
    });
  }

  return repositories;
}

/**
 * Project settings result with decryption status
 */
export interface ProjectSettingsResult {
  settings: ProjectSettingsData;
  decryptionStatus: {
    oAuthDecrypted: boolean;
    oAuthError?: string;
    smtpDecrypted: boolean;
    smtpError?: string;
  };
}

/**
 * Read project settings from console database
 * Table: _console_projects
 * Contains OAuth providers, auth settings, services config
 *
 * Note: oAuthProviders and smtp fields are encrypted at the database level
 * (filter: ['json', 'encrypt']). If opensslKey is provided, we decrypt them.
 *
 * Returns both the settings and decryption status so callers can report failures.
 */
export async function readProjectSettings(
  db: DatabaseConnection,
  projectId: string,
  opensslKey?: string,
  onProgress?: ProgressCallback
): Promise<ProjectSettingsResult | null> {
  const tableName = '_console_projects';

  if (!(await db.tableExists(tableName))) {
    return null;
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT *
    FROM \`${tableName}\`
    WHERE _uid = ?
    LIMIT 1
  `, [projectId]);

  if (rows.length === 0) {
    return null;
  }

  const row = rows[0];

  // Track decryption status to report to caller
  const decryptionStatus = {
    oAuthDecrypted: true,
    oAuthError: undefined as string | undefined,
    smtpDecrypted: true,
    smtpError: undefined as string | undefined,
  };

  // Decrypt oAuthProviders if it's encrypted (whole field is encrypted, not just secrets)
  // CRITICAL: If decryption fails, we MUST set to empty JSON, not the encrypted blob
  // Otherwise parseJson() will parse the encryption envelope as valid JSON, causing OAuth to appear disabled
  let oAuthProvidersRaw = row.oAuthProviders;
  const oAuthIsEncrypted = typeof oAuthProvidersRaw === 'string' && isEncryptedValue(oAuthProvidersRaw);
  if (oAuthIsEncrypted) {
    if (opensslKey) {
      const decrypted = decrypt(oAuthProvidersRaw, opensslKey);
      if (decrypted !== null) {
        oAuthProvidersRaw = decrypted;
        decryptionStatus.oAuthDecrypted = true;
      } else {
        decryptionStatus.oAuthDecrypted = false;
        decryptionStatus.oAuthError = 'Decryption failed - OPENSSL key incorrect or data corrupted';
        oAuthProvidersRaw = '{}';  // Explicit empty to prevent encryption envelope being parsed
      }
    } else {
      decryptionStatus.oAuthDecrypted = false;
      decryptionStatus.oAuthError = 'Field is encrypted but no OPENSSL key provided';
      oAuthProvidersRaw = '{}';  // Explicit empty to prevent encryption envelope being parsed
    }
  } else if (oAuthProvidersRaw === null || oAuthProvidersRaw === undefined) {
    // Not encrypted, just empty
    oAuthProvidersRaw = '{}';
  }
  // else: already decrypted JSON or plain text

  // Decrypt smtp if it's encrypted (whole field is encrypted)
  // Same fix: MUST set to empty JSON if decryption fails
  let smtpRaw = row.smtp;
  const smtpIsEncrypted = typeof smtpRaw === 'string' && isEncryptedValue(smtpRaw);
  if (smtpIsEncrypted) {
    if (opensslKey) {
      const decrypted = decrypt(smtpRaw, opensslKey);
      if (decrypted !== null) {
        smtpRaw = decrypted;
        decryptionStatus.smtpDecrypted = true;
      } else {
        decryptionStatus.smtpDecrypted = false;
        decryptionStatus.smtpError = 'Decryption failed - OPENSSL key incorrect or data corrupted';
        smtpRaw = '{}';  // Explicit empty to prevent encryption envelope being parsed
      }
    } else {
      decryptionStatus.smtpDecrypted = false;
      decryptionStatus.smtpError = 'Field is encrypted but no OPENSSL key provided';
      smtpRaw = '{}';  // Explicit empty to prevent encryption envelope being parsed
    }
  } else if (smtpRaw === null || smtpRaw === undefined) {
    // Not encrypted, just empty
    smtpRaw = '{}';
  }
  // else: already decrypted JSON or plain text

  const settings: ProjectSettingsData = {
    _id: row._id,
    _uid: row._uid,
    _createdAt: row._createdAt,
    _updatedAt: row._updatedAt,
    name: row.name,
    teamId: row.teamId,
    teamInternalId: row.teamInternalId,
    region: row.region,
    description: row.description,
    logo: row.logo,
    url: row.url,
    version: row.version,
    legalName: row.legalName,
    legalCountry: row.legalCountry,
    legalState: row.legalState,
    legalCity: row.legalCity,
    legalAddress: row.legalAddress,
    legalTaxId: row.legalTaxId,
    services: parseJson(row.services) as Record<string, boolean> || {},
    apis: parseJson(row.apis) as Record<string, boolean> || {},
    auths: parseJson(row.auths) || {},
    oAuthProviders: transformOAuthProvidersToNested(parseJson(oAuthProvidersRaw) || {}),
    smtp: parseJson(smtpRaw) || {},
    templates: parseJson(row.templates) || {},
    database: row.database,
    accessedAt: row.accessedAt,
    search: row.search,
  };

  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'projectSettings',
      current: 1,
      total: 1,
      message: 'Read project settings',
    });
  }

  return { settings, decryptionStatus };
}

/**
 * Read identities (OAuth) with typed data
 */
export async function readIdentitiesTyped(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<IdentityData[]> {
  const tableName = `_${projectInternalId}_identities`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const identities: IdentityData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      identities.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        userInternalId: row.userInternalId,
        userId: row.userId,
        provider: row.provider,
        providerUid: row.providerUid,
        providerEmail: row.providerEmail,
        providerAccessToken: row.providerAccessToken, // Encrypted
        providerAccessTokenExpiry: row.providerAccessTokenExpiry,
        providerRefreshToken: row.providerRefreshToken, // Encrypted
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'identities',
        current: Math.min(offset, total),
        total,
        message: `Reading identities ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return identities;
}

/**
 * Read tokens with typed data
 */
export async function readTokensTyped(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<TokenData[]> {
  const tableName = `_${projectInternalId}_tokens`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const tokens: TokenData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      tokens.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        userInternalId: row.userInternalId,
        userId: row.userId,
        type: row.type,
        secret: row.secret, // Encrypted
        expire: row.expire,
        phrase: row.phrase,
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'tokens',
        current: Math.min(offset, total),
        total,
        message: `Reading tokens ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return tokens;
}

/**
 * Read targets with typed data
 */
export async function readTargetsTyped(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<TargetData[]> {
  const tableName = `_${projectInternalId}_targets`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const targets: TargetData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      targets.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        userInternalId: row.userInternalId,
        userId: row.userId,
        providerInternalId: row.providerInternalId,
        providerId: row.providerId,
        providerType: row.providerType,
        identifier: row.identifier,
        name: row.name,
        expired: Boolean(row.expired),
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'targets',
        current: Math.min(offset, total),
        total,
        message: `Reading targets ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return targets;
}

/**
 * Read challenges with typed data
 */
export async function readChallengesTyped(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<ChallengeData[]> {
  const tableName = `_${projectInternalId}_challenges`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const challenges: ChallengeData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT *
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      challenges.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        userInternalId: row.userInternalId,
        userId: row.userId,
        type: row.type,
        token: row.token, // Encrypted
        expire: row.expire,
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'challenges',
        current: Math.min(offset, total),
        total,
        message: `Reading challenges ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return challenges;
}

/**
 * Read stats (usage statistics) from a project
 * Table: _${projectInternalId}_stats
 */
export async function readStats(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<StatsData[]> {
  const tableName = `_${projectInternalId}_stats`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  const total = await db.getTableRowCount(tableName);
  const stats: StatsData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT
        _id,
        _uid,
        _createdAt,
        _updatedAt,
        metric,
        region,
        value,
        time,
        period
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      stats.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        metric: row.metric,
        region: row.region,
        value: row.value,
        time: row.time,
        period: row.period,
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'stats',
        current: Math.min(offset, total),
        total,
        message: `Reading stats ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return stats;
}

/**
 * Read schedules (cron schedules for functions/messages) from a project
 * Table: _console_schedules (console-level table, filtered by projectId)
 */
export async function readSchedules(
  db: DatabaseConnection,
  projectId: string,
  onProgress?: ProgressCallback
): Promise<ScheduleData[]> {
  const tableName = '_console_schedules';

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  // Count only schedules for this project
  const countResult = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) as count FROM \`${tableName}\` WHERE projectId = ?`,
    [projectId]
  );
  const total = countResult[0]?.count || 0;

  if (total === 0) {
    return [];
  }

  const schedules: ScheduleData[] = [];
  let offset = 0;

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT
        _id,
        _uid,
        _createdAt,
        _updatedAt,
        resourceType,
        resourceInternalId,
        resourceId,
        resourceUpdatedAt,
        projectId,
        schedule,
        data,
        active,
        region
      FROM \`${tableName}\`
      WHERE projectId = ?
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [projectId, BATCH_SIZE, offset]);

    for (const row of rows) {
      schedules.push({
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        resourceType: row.resourceType,
        resourceInternalId: row.resourceInternalId,
        resourceId: row.resourceId,
        resourceUpdatedAt: row.resourceUpdatedAt,
        projectId: row.projectId,
        schedule: row.schedule,
        data: row.data, // Encrypted
        active: row.active,
        region: row.region,
      });
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'schedules',
        current: Math.min(offset, total),
        total,
        message: `Reading schedules ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return schedules;
}

/**
 * Read database metadata
 */
export async function readDatabases(
  db: DatabaseConnection,
  projectInternalId: string
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'databases');
}

/**
 * Read bucket metadata
 */
export async function readBuckets(
  db: DatabaseConnection,
  projectInternalId: string
): Promise<DocumentData[]> {
  return readCollection(db, projectInternalId, 'buckets');
}

/**
 * Generic collection reader
 */
async function readCollection(
  db: DatabaseConnection,
  projectInternalId: string,
  collectionName: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  const tableName = `_${projectInternalId}_${collectionName}`;

  if (!(await db.tableExists(tableName))) {
    return [];
  }

  return readGenericTable(db, tableName, collectionName, onProgress);
}

/**
 * Generic table reader
 */
async function readGenericTable(
  db: DatabaseConnection,
  tableName: string,
  resourceName: string,
  onProgress?: ProgressCallback
): Promise<DocumentData[]> {
  const total = await db.getTableRowCount(tableName);
  const documents: DocumentData[] = [];
  let offset = 0;

  // Get all columns for this table
  const columns = await db.getTableColumns(tableName);
  const columnNames = columns.map(c => `\`${c.name}\``).join(', ');

  while (offset < total) {
    const rows = await db.query<RowDataPacket[]>(`
      SELECT ${columnNames}
      FROM \`${tableName}\`
      ORDER BY _id
      LIMIT ? OFFSET ?
    `, [BATCH_SIZE, offset]);

    for (const row of rows) {
      const doc: DocumentData = {
        _id: row._id,
        _uid: row._uid,
        _createdAt: row._createdAt,
        _updatedAt: row._updatedAt,
        _permissions: row._permissions || '[]',
      };

      // Add all other columns
      for (const col of columns) {
        if (!['_id', '_uid', '_createdAt', '_updatedAt', '_permissions'].includes(col.name)) {
          doc[col.name] = parseJsonIfNeeded(row[col.name], col.type);
        }
      }

      documents.push(doc);
    }

    offset += BATCH_SIZE;

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: resourceName,
        current: Math.min(offset, total),
        total,
        message: `Reading ${resourceName} ${Math.min(offset, total)}/${total}`,
      });
    }
  }

  return documents;
}

/**
 * Get counts of all transferable resources in a project
 */
export async function getProjectResourceCounts(
  db: DatabaseConnection,
  projectInternalId: string
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const prefix = `_${projectInternalId}_`;

  const collections = [
    'users', 'sessions', 'teams', 'memberships', 'tokens',
    'databases', 'buckets', 'functions', 'deployments', 'builds', 'executions'
  ];

  for (const name of collections) {
    const tableName = `${prefix}${name}`;
    if (await db.tableExists(tableName)) {
      counts[name] = await db.getTableRowCount(tableName);
    } else {
      counts[name] = 0;
    }
  }

  // Count user-created databases and their collections/documents
  const databases = await readDatabases(db, projectInternalId);
  counts.userDatabases = databases.length;

  let totalCollections = 0;
  let totalDocuments = 0;

  for (const database of databases) {
    // Find collections for this database
    const collectionsTableName = `${prefix}database_${database._id}_collections`;
    if (await db.tableExists(collectionsTableName)) {
      const dbCollections = await db.getTableRowCount(collectionsTableName);
      totalCollections += dbCollections;

      // Count documents in each collection
      const tables = await db.listProjectTables(projectInternalId);
      const docTables = tables.filter(t =>
        t.startsWith(`${prefix}${database._id}_`) &&
        !t.endsWith('_perms') &&
        t !== collectionsTableName
      );

      for (const docTable of docTables) {
        totalDocuments += await db.getTableRowCount(docTable);
      }
    }
  }

  counts.userCollections = totalCollections;
  counts.userDocuments = totalDocuments;

  // Count files in buckets
  const buckets = await readBuckets(db, projectInternalId);
  let totalFiles = 0;
  for (const bucket of buckets) {
    const filesTableName = `${prefix}bucket_${bucket._id}`;
    if (await db.tableExists(filesTableName)) {
      totalFiles += await db.getTableRowCount(filesTableName);
    }
  }
  counts.files = totalFiles;

  return counts;
}

/**
 * Read attribute metadata to identify encrypted attributes for a collection
 * Queries the _{projectInternalId}_attributes table and returns a Set of
 * attribute keys that have the 'encrypt' filter.
 */
export async function readAttributeMetadata(
  db: DatabaseConnection,
  projectInternalId: string,
  databaseInternalId: string,
  collectionInternalId: string
): Promise<Set<string>> {
  const tableName = `_${projectInternalId}_attributes`;

  if (!(await db.tableExists(tableName))) {
    return new Set();
  }

  const rows = await db.query<RowDataPacket[]>(`
    SELECT \`key\`, filters
    FROM \`${tableName}\`
    WHERE databaseInternalId = ? AND collectionInternalId = ?
  `, [databaseInternalId, collectionInternalId]);

  const encryptedAttributes = new Set<string>();

  for (const row of rows) {
    // filters is stored as JSON string array
    let filters: string[] = [];
    if (typeof row.filters === 'string') {
      try {
        filters = JSON.parse(row.filters);
      } catch {
        filters = [];
      }
    } else if (Array.isArray(row.filters)) {
      filters = row.filters;
    }

    if (Array.isArray(filters) && filters.includes('encrypt')) {
      encryptedAttributes.add(row.key);
    }
  }

  return encryptedAttributes;
}

function parseJson(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'object') {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return null;
}

function parseJsonArray(value: unknown): string[] {
  if (value === null || value === undefined) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonIfNeeded(value: unknown, columnType: string): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  // JSON columns are already parsed by mysql2
  if (columnType.toLowerCase() === 'json') {
    return value;
  }

  // TEXT/VARCHAR might contain JSON
  if (typeof value === 'string') {
    // Try to parse as JSON if it looks like JSON
    if ((value.startsWith('{') && value.endsWith('}')) ||
        (value.startsWith('[') && value.endsWith(']'))) {

      // For objects, check if it's an encrypted envelope BEFORE parsing
      // Encrypted envelopes must stay as strings for proper re-encryption downstream
      if (value.startsWith('{')) {
        try {
          const parsed = JSON.parse(value);
          // Check if this looks like an Appwrite encrypted envelope
          // Format: {data, method, iv, tag, version}
          if (typeof parsed === 'object' &&
              parsed !== null &&
              'data' in parsed &&
              'method' in parsed &&
              'iv' in parsed &&
              'tag' in parsed &&
              'version' in parsed) {
            // It's an encrypted envelope - return original string, don't parse
            return value;
          }
          // Not an encrypted envelope - return parsed object
          return parsed;
        } catch {
          return value;
        }
      }

      // Arrays - parse normally
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }
  }

  return value;
}
