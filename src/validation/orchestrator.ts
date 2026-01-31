/**
 * Validation Orchestrator
 *
 * Coordinates the validation process across all selected resources.
 * Uses existing database reader functions to fetch data from both
 * source and destination databases, then compares them.
 */

import type {
  ValidationConfig,
  ValidationResult,
  ValidationProgress,
  ValidationProgressCallback,
  ResourceValidationResult,
  ValidationSummary,
  IntegrityCheckResult,
  IntegrityIssue,
} from './types.js';
import { createConnection, type DatabaseConnection } from '../transfer/db/connection.js';
import {
  readUsers,
  readSessions,
  readAuthenticators,
  readIdentitiesTyped,
  readTokensTyped,
  readTargetsTyped,
  readChallengesTyped,
  readTeams,
  readMemberships,
  readDocuments,
  readFiles,
  readDatabases,
  readBuckets,
  readFunctions,
  readSites,
  readVariables,
  readSchedules,
  readStats,
  readPlatforms,
  readKeys,
  readDevKeys,
  readWebhooks,
  readRules,
  readInstallations,
  readRepositories,
  readMessagingProviders,
  readProjectSettings,
} from '../transfer/db/reader.js';
import { compareRecordSets } from './comparator.js';
import { isEncryptedValue, decrypt } from '../transfer/crypto.js';

/**
 * Decrypt a single field value if it's encrypted
 */
function decryptField(value: string | null | undefined, key: string | undefined): string | null | undefined {
  if (!value || !key) return value;
  if (typeof value !== 'string') return value;
  if (!isEncryptedValue(value)) return value;

  const decrypted = decrypt(value, key);
  return decrypted !== null ? decrypted : value; // Return original if decrypt fails
}

/**
 * Decrypt each element in an array (elements are individually encrypted)
 */
function decryptArrayElements(
  arr: string[] | null | undefined,
  key: string | undefined
): string[] | null | undefined {
  if (!arr || !key || !Array.isArray(arr)) return arr;

  return arr.map(element => {
    if (typeof element === 'string' && isEncryptedValue(element)) {
      const decrypted = decrypt(element, key);
      return decrypted !== null ? decrypted : element;
    }
    return element;
  });
}

/**
 * Decrypt encrypted fields in identity records
 */
function decryptIdentities<T extends { providerAccessToken?: string | null; providerRefreshToken?: string | null; secrets?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    providerAccessToken: decryptField(r.providerAccessToken, opensslKey) ?? r.providerAccessToken,
    providerRefreshToken: decryptField(r.providerRefreshToken, opensslKey) ?? r.providerRefreshToken,
    secrets: decryptField(r.secrets, opensslKey) ?? r.secrets,
  }));
}

/**
 * Decrypt encrypted fields in token records
 */
function decryptTokens<T extends { secret?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    secret: decryptField(r.secret, opensslKey) ?? r.secret,
  }));
}

/**
 * Decrypt encrypted fields in authenticator records
 */
function decryptAuthenticators<T extends { data?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    data: decryptField(r.data, opensslKey) ?? r.data,
  }));
}

/**
 * Decrypt encrypted fields in challenge records
 */
function decryptChallenges<T extends { token?: string | null; code?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    token: decryptField(r.token, opensslKey) ?? r.token,
    code: decryptField(r.code, opensslKey) ?? r.code,
  }));
}

/**
 * Decrypt encrypted fields in API key records
 */
function decryptKeys<T extends { secret?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    secret: decryptField(r.secret, opensslKey) ?? r.secret,
  }));
}

/**
 * Decrypt encrypted fields in webhook records
 */
function decryptWebhooks<T extends { httpPass?: string | null; signatureKey?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    httpPass: decryptField(r.httpPass, opensslKey) ?? r.httpPass,
    signatureKey: decryptField(r.signatureKey, opensslKey) ?? r.signatureKey,
  }));
}

/**
 * Decrypt encrypted fields in variable records (when secret=true)
 */
function decryptVariables<T extends { value?: string | null; secret?: boolean }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => {
    if (!r.secret) return r; // Only decrypt secret variables
    return {
      ...r,
      value: decryptField(r.value, opensslKey) ?? r.value,
    };
  });
}

/**
 * Decrypt encrypted fields in session records
 */
function decryptSessions<T extends { providerAccessToken?: string | null; providerRefreshToken?: string | null; secret?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    providerAccessToken: decryptField(r.providerAccessToken, opensslKey) ?? r.providerAccessToken,
    providerRefreshToken: decryptField(r.providerRefreshToken, opensslKey) ?? r.providerRefreshToken,
    secret: decryptField(r.secret, opensslKey) ?? r.secret,
  }));
}

/**
 * Decrypt encrypted fields in membership records
 */
function decryptMemberships<T extends Record<string, unknown>>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => {
    const secret = r.secret as string | null | undefined;
    return {
      ...r,
      secret: decryptField(secret, opensslKey) ?? secret,
    };
  });
}

/**
 * Decrypt encrypted fields in schedule records
 */
function decryptSchedules<T extends { data?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    data: decryptField(r.data, opensslKey) ?? r.data,
  }));
}

/**
 * Decrypt encrypted fields in installation records
 */
function decryptInstallations<T extends { personalAccessToken?: string | null; personalRefreshToken?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    personalAccessToken: decryptField(r.personalAccessToken, opensslKey) ?? r.personalAccessToken,
    personalRefreshToken: decryptField(r.personalRefreshToken, opensslKey) ?? r.personalRefreshToken,
  }));
}

/**
 * Decrypt encrypted fields in messaging provider records
 */
function decryptMessagingProviders<T extends { credentials?: string | null }>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    credentials: decryptField(r.credentials, opensslKey) ?? r.credentials,
  }));
}

/**
 * Decrypt encrypted fields in user records
 */
function decryptUsers<T extends {
  password?: string | null;
  mfaRecoveryCodes?: string[] | null;
  passwordHistory?: string[] | null;
}>(
  records: T[],
  opensslKey?: string
): T[] {
  if (!opensslKey) return records;
  return records.map(r => ({
    ...r,
    password: decryptField(r.password, opensslKey) ?? r.password,
    mfaRecoveryCodes: decryptArrayElements(r.mfaRecoveryCodes, opensslKey) ?? r.mfaRecoveryCodes,
    passwordHistory: decryptArrayElements(r.passwordHistory, opensslKey) ?? r.passwordHistory,
  }));
}

/**
 * Validation Orchestrator class
 */
export class ValidationOrchestrator {
  private config: ValidationConfig;
  private sourceDb: DatabaseConnection | null = null;
  private destDb: DatabaseConnection | null = null;
  private onProgress?: ValidationProgressCallback;

  constructor(config: ValidationConfig, onProgress?: ValidationProgressCallback) {
    this.config = config;
    this.onProgress = onProgress;
  }

  /**
   * Initialize database connections
   */
  private async initialize(): Promise<void> {
    this.reportProgress('connecting', 'source', 0, 0, 'Connecting to source database...');
    this.sourceDb = await createConnection(this.config.source.database);

    this.reportProgress('connecting', 'destination', 0, 0, 'Connecting to destination database...');
    this.destDb = await createConnection(this.config.destination.database);
  }

  /**
   * Cleanup database connections
   */
  private async cleanup(): Promise<void> {
    if (this.sourceDb) {
      await this.sourceDb.disconnect();
      this.sourceDb = null;
    }
    if (this.destDb) {
      await this.destDb.disconnect();
      this.destDb = null;
    }
  }

  /**
   * Report progress to callback
   */
  private reportProgress(
    phase: ValidationProgress['phase'],
    resource: string,
    current: number,
    total: number,
    message: string
  ): void {
    if (this.onProgress) {
      this.onProgress({ phase, resource, current, total, message });
    }
  }

  /**
   * Execute the validation
   */
  async execute(): Promise<ValidationResult> {
    const startTime = Date.now();
    const resourceResults: ResourceValidationResult[] = [];
    const integrityChecks: IntegrityCheckResult[] = [];

    try {
      await this.initialize();

      // Get project internal IDs and project IDs
      const { srcInternalId, destInternalId, srcProjectId, destProjectId } = await this.getProjectInternalIds();

      const r = this.config.resources;

      if (r.users) {
        resourceResults.push(await this.validateUsers(srcInternalId, destInternalId));
      }

      if (r.sessions) {
        resourceResults.push(await this.validateSessions(srcInternalId, destInternalId));
      }

      if (r.authenticators) {
        resourceResults.push(await this.validateAuthenticators(srcInternalId, destInternalId));
      }

      if (r.identities) {
        resourceResults.push(await this.validateIdentities(srcInternalId, destInternalId));
      }

      if (r.tokens) {
        resourceResults.push(await this.validateTokens(srcInternalId, destInternalId));
      }

      if (r.targets) {
        resourceResults.push(await this.validateTargets(srcInternalId, destInternalId));
      }

      if (r.challenges) {
        resourceResults.push(await this.validateChallenges(srcInternalId, destInternalId));
      }

      if (r.teams) {
        resourceResults.push(await this.validateTeams(srcInternalId, destInternalId));
      }

      if (r.memberships) {
        resourceResults.push(await this.validateMemberships(srcInternalId, destInternalId));
      }

      if (r.documents) {
        const docResults = await this.validateDocuments(srcInternalId, destInternalId);
        resourceResults.push(...docResults);
      }

      if (r.fileMetadata) {
        const fileResults = await this.validateFileMetadata(srcInternalId, destInternalId);
        resourceResults.push(...fileResults);
      }

      if (r.projectSettings) {
        resourceResults.push(await this.validateProjectSettings(srcProjectId, destProjectId));
      }

      if (r.platforms) {
        resourceResults.push(await this.validatePlatforms(srcInternalId, destInternalId));
      }

      if (r.keys) {
        resourceResults.push(await this.validateKeys(srcInternalId, destInternalId));
      }

      if (r.devKeys) {
        resourceResults.push(await this.validateDevKeys(srcInternalId, destInternalId));
      }

      if (r.webhooks) {
        resourceResults.push(await this.validateWebhooks(srcInternalId, destInternalId));
      }

      if (r.rules) {
        resourceResults.push(await this.validateRules(srcInternalId, destInternalId));
      }

      if (r.functions) {
        resourceResults.push(await this.validateFunctions(srcInternalId, destInternalId));
      }

      if (r.sites) {
        resourceResults.push(await this.validateSites(srcInternalId, destInternalId));
      }

      if (r.variables) {
        resourceResults.push(await this.validateVariables(srcInternalId, destInternalId));
      }

      if (r.schedules) {
        resourceResults.push(await this.validateSchedules(srcProjectId, destProjectId));
      }

      if (r.stats) {
        resourceResults.push(await this.validateStats(srcInternalId, destInternalId));
      }

      if (r.installations) {
        resourceResults.push(await this.validateInstallations(srcInternalId, destInternalId));
      }

      if (r.repositories) {
        resourceResults.push(await this.validateRepositories(srcInternalId, destInternalId));
      }

      if (r.messagingProviders) {
        resourceResults.push(await this.validateMessagingProviders(srcInternalId, destInternalId));
      }

      if (r.crossReferences) {
        integrityChecks.push(await this.validateCrossReferences(srcInternalId, destInternalId));
      }

      if (r.encryptionCheck) {
        integrityChecks.push(await this.validateEncryptionConsistency(srcInternalId, destInternalId));
      }

      this.reportProgress('complete', '', 0, 0, 'Validation complete');

    } finally {
      await this.cleanup();
    }

    // Calculate summary
    const summary = this.calculateSummary(resourceResults);

    // Check if integrity checks passed
    const integrityPassed = integrityChecks.every(check => check.passed);

    return {
      success: summary.totalDifferent === 0 &&
               summary.totalSourceOnly === 0 &&
               summary.totalDestOnly === 0 &&
               integrityPassed,
      resources: resourceResults,
      summary,
      integrityChecks,
      duration: Date.now() - startTime,
    };
  }

  /**
   * Get project internal IDs and project IDs from database
   */
  private async getProjectInternalIds(): Promise<{
    srcInternalId: string;
    destInternalId: string;
    srcProjectId: string;
    destProjectId: string;
  }> {
    if (!this.sourceDb || !this.destDb) {
      throw new Error('Database connections not initialized');
    }

    const srcProjects = await this.sourceDb.listProjects();
    const destProjects = await this.destDb.listProjects();

    const srcProject = srcProjects.find(p => p.id === this.config.source.api.projectId);
    const destProject = destProjects.find(p => p.id === this.config.destination.api.projectId);

    if (!srcProject) {
      throw new Error(`Source project ${this.config.source.api.projectId} not found`);
    }
    if (!destProject) {
      throw new Error(`Destination project ${this.config.destination.api.projectId} not found`);
    }

    return {
      srcInternalId: srcProject.internalId,
      destInternalId: destProject.internalId,
      srcProjectId: srcProject.id,
      destProjectId: destProject.id,
    };
  }

  /**
   * Validate users
   */
  private async validateUsers(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'users', 0, 0, 'Reading source users...');
    const sourceUsersRaw = await readUsers(
      this.sourceDb!,
      srcInternalId,
      this.config.source.appwriteVersion
    );
    const sourceUsers = decryptUsers(sourceUsersRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'users', 0, 0, 'Reading destination users...');
    const destUsersRaw = await readUsers(
      this.destDb!,
      destInternalId,
      this.config.destination.appwriteVersion
    );
    const destUsers = decryptUsers(destUsersRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'users', 0, 0, `Comparing ${sourceUsers.length} users...`);
    return compareRecordSets(
      sourceUsers as unknown as Record<string, unknown>[],
      destUsers as unknown as Record<string, unknown>[],
      'users'
    );
  }

  /**
   * Validate sessions
   */
  private async validateSessions(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'sessions', 0, 0, 'Reading source sessions...');
    const sourceSessionsRaw = await readSessions(this.sourceDb!, srcInternalId);
    const sourceSessions = decryptSessions(sourceSessionsRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'sessions', 0, 0, 'Reading destination sessions...');
    const destSessionsRaw = await readSessions(this.destDb!, destInternalId);
    const destSessions = decryptSessions(destSessionsRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'sessions', 0, 0, `Comparing ${sourceSessions.length} sessions...`);
    return compareRecordSets(
      sourceSessions as unknown as Record<string, unknown>[],
      destSessions as unknown as Record<string, unknown>[],
      'sessions'
    );
  }

  /**
   * Validate teams
   */
  private async validateTeams(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'teams', 0, 0, 'Reading source teams...');
    const sourceTeams = await readTeams(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'teams', 0, 0, 'Reading destination teams...');
    const destTeams = await readTeams(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'teams', 0, 0, `Comparing ${sourceTeams.length} teams...`);
    return compareRecordSets(
      sourceTeams as unknown as Record<string, unknown>[],
      destTeams as unknown as Record<string, unknown>[],
      'teams'
    );
  }

  /**
   * Validate memberships
   */
  private async validateMemberships(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'memberships', 0, 0, 'Reading source memberships...');
    const sourceMembershipsRaw = await readMemberships(this.sourceDb!, srcInternalId);
    const sourceMemberships = decryptMemberships(sourceMembershipsRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'memberships', 0, 0, 'Reading destination memberships...');
    const destMembershipsRaw = await readMemberships(this.destDb!, destInternalId);
    const destMemberships = decryptMemberships(destMembershipsRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'memberships', 0, 0, `Comparing ${sourceMemberships.length} memberships...`);
    return compareRecordSets(
      sourceMemberships as unknown as Record<string, unknown>[],
      destMemberships as unknown as Record<string, unknown>[],
      'memberships'
    );
  }

  /**
   * Validate documents across all databases and collections
   */
  private async validateDocuments(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult[]> {
    const results: ResourceValidationResult[] = [];

    // Discover source databases
    this.reportProgress('reading', 'documents', 0, 0, 'Discovering databases...');
    const databases = await readDatabases(this.sourceDb!, srcInternalId);

    // Get database internal IDs
    const srcDbMapping = await this.sourceDb!.getDatabaseInternalIds(srcInternalId);
    const destDbMapping = await this.destDb!.getDatabaseInternalIds(destInternalId);

    for (const database of databases) {
      const dbUid = database._uid as string;
      const srcDbInternalId = srcDbMapping.get(dbUid);

      if (!srcDbInternalId) {
        continue;
      }

      // Get collection internal IDs for this database
      const srcCollMapping = await this.sourceDb!.getCollectionInternalIds(srcInternalId, srcDbInternalId);

      // For each collection in source
      for (const [collUid, srcCollInternalId] of srcCollMapping) {
        const resourceType = `documents:${dbUid}/${collUid}`;
        this.reportProgress('reading', resourceType, 0, 0, `Reading ${collUid}...`);

        const sourceDocs = await readDocuments(
          this.sourceDb!,
          srcInternalId,
          srcDbInternalId,
          srcCollInternalId
        );

        // Try to find matching in destination
        const destDbInternalId = destDbMapping.get(dbUid);
        if (destDbInternalId) {
          const destCollMapping = await this.destDb!.getCollectionInternalIds(destInternalId, destDbInternalId);
          const destCollInternalId = destCollMapping.get(collUid);

          if (destCollInternalId) {
            const destDocs = await readDocuments(
              this.destDb!,
              destInternalId,
              destDbInternalId,
              destCollInternalId
            );

            this.reportProgress('comparing', resourceType, 0, 0, `Comparing ${sourceDocs.length} documents...`);
            results.push(compareRecordSets(
              sourceDocs as unknown as Record<string, unknown>[],
              destDocs as unknown as Record<string, unknown>[],
              resourceType
            ));
          } else {
            // Collection doesn't exist in destination
            results.push({
              resourceType,
              sourceCount: sourceDocs.length,
              destCount: 0,
              matchingCount: 0,
              sourceOnlyCount: sourceDocs.length,
              destOnlyCount: 0,
              differentCount: 0,
              differences: sourceDocs.map(d => ({
                id: d._uid as string,
                status: 'source_only' as const,
                resourceType,
                sourceRecord: d as unknown as Record<string, unknown>,
              })),
            });
          }
        } else {
          // Database doesn't exist in destination
          results.push({
            resourceType,
            sourceCount: sourceDocs.length,
            destCount: 0,
            matchingCount: 0,
            sourceOnlyCount: sourceDocs.length,
            destOnlyCount: 0,
            differentCount: 0,
            differences: sourceDocs.map(d => ({
              id: d._uid as string,
              status: 'source_only' as const,
              resourceType,
              sourceRecord: d as unknown as Record<string, unknown>,
            })),
          });
        }
      }
    }

    return results;
  }

  /**
   * Validate file metadata across all buckets
   */
  private async validateFileMetadata(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult[]> {
    const results: ResourceValidationResult[] = [];

    // Discover source buckets
    this.reportProgress('reading', 'files', 0, 0, 'Discovering buckets...');
    const buckets = await readBuckets(this.sourceDb!, srcInternalId);

    for (const bucket of buckets) {
      const bucketUid = bucket._uid as string;
      const bucketInternalId = String(bucket._id);
      const resourceType = `files:${bucketUid}`;

      this.reportProgress('reading', resourceType, 0, 0, `Reading ${bucket.name || bucketUid}...`);

      const sourceFiles = await readFiles(this.sourceDb!, srcInternalId, bucketInternalId);

      // Try to find matching bucket in destination
      const destBuckets = await readBuckets(this.destDb!, destInternalId);
      const destBucket = destBuckets.find(b => b._uid === bucketUid);

      if (destBucket) {
        const destBucketInternalId = String(destBucket._id);
        const destFiles = await readFiles(this.destDb!, destInternalId, destBucketInternalId);

        this.reportProgress('comparing', resourceType, 0, 0, `Comparing ${sourceFiles.length} files...`);
        results.push(compareRecordSets(
          sourceFiles as unknown as Record<string, unknown>[],
          destFiles as unknown as Record<string, unknown>[],
          resourceType
        ));
      } else {
        // Bucket doesn't exist in destination
        results.push({
          resourceType,
          sourceCount: sourceFiles.length,
          destCount: 0,
          matchingCount: 0,
          sourceOnlyCount: sourceFiles.length,
          destOnlyCount: 0,
          differentCount: 0,
          differences: sourceFiles.map(f => ({
            id: f._uid as string,
            status: 'source_only' as const,
            resourceType,
            sourceRecord: f as unknown as Record<string, unknown>,
          })),
        });
      }
    }

    return results;
  }

  /**
   * Validate authenticators
   */
  private async validateAuthenticators(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'authenticators', 0, 0, 'Reading source authenticators...');
    const sourceDataRaw = await readAuthenticators(this.sourceDb!, srcInternalId);
    const sourceData = decryptAuthenticators(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'authenticators', 0, 0, 'Reading destination authenticators...');
    const destDataRaw = await readAuthenticators(this.destDb!, destInternalId);
    const destData = decryptAuthenticators(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'authenticators', 0, 0, `Comparing ${sourceData.length} authenticators...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'authenticators'
    );
  }

  /**
   * Validate identities
   */
  private async validateIdentities(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'identities', 0, 0, 'Reading source identities...');
    const sourceDataRaw = await readIdentitiesTyped(this.sourceDb!, srcInternalId);
    const sourceData = decryptIdentities(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'identities', 0, 0, 'Reading destination identities...');
    const destDataRaw = await readIdentitiesTyped(this.destDb!, destInternalId);
    const destData = decryptIdentities(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'identities', 0, 0, `Comparing ${sourceData.length} identities...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'identities'
    );
  }

  /**
   * Validate tokens
   */
  private async validateTokens(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'tokens', 0, 0, 'Reading source tokens...');
    const sourceDataRaw = await readTokensTyped(this.sourceDb!, srcInternalId);
    const sourceData = decryptTokens(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'tokens', 0, 0, 'Reading destination tokens...');
    const destDataRaw = await readTokensTyped(this.destDb!, destInternalId);
    const destData = decryptTokens(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'tokens', 0, 0, `Comparing ${sourceData.length} tokens...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'tokens'
    );
  }

  /**
   * Validate targets
   */
  private async validateTargets(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'targets', 0, 0, 'Reading source targets...');
    const sourceData = await readTargetsTyped(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'targets', 0, 0, 'Reading destination targets...');
    const destData = await readTargetsTyped(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'targets', 0, 0, `Comparing ${sourceData.length} targets...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'targets'
    );
  }

  /**
   * Validate challenges
   */
  private async validateChallenges(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'challenges', 0, 0, 'Reading source challenges...');
    const sourceDataRaw = await readChallengesTyped(this.sourceDb!, srcInternalId);
    const sourceData = decryptChallenges(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'challenges', 0, 0, 'Reading destination challenges...');
    const destDataRaw = await readChallengesTyped(this.destDb!, destInternalId);
    const destData = decryptChallenges(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'challenges', 0, 0, `Comparing ${sourceData.length} challenges...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'challenges'
    );
  }

  /**
   * Validate project settings
   */
  private async validateProjectSettings(
    srcProjectId: string,
    destProjectId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'projectSettings', 0, 0, 'Reading source project settings...');
    const sourceSettings = await readProjectSettings(
      this.sourceDb!,
      srcProjectId,
      this.config.source.opensslKey
    );

    this.reportProgress('reading', 'projectSettings', 0, 0, 'Reading destination project settings...');
    const destSettings = await readProjectSettings(
      this.destDb!,
      destProjectId,
      this.config.destination.opensslKey
    );

    // Compare key fields
    const differences: Array<{ id: string; status: 'different'; resourceType: string; fields: Array<{ field: string; sourceValue: unknown; destValue: unknown }> }> = [];

    if (sourceSettings && destSettings) {
      const fieldsToCompare = ['services', 'apis', 'auths', 'oAuthProviders', 'smtp', 'templates'];
      const fieldDiffs: Array<{ field: string; sourceValue: unknown; destValue: unknown }> = [];

      for (const field of fieldsToCompare) {
        const srcVal = (sourceSettings as unknown as Record<string, unknown>)[field];
        const destVal = (destSettings as unknown as Record<string, unknown>)[field];

        if (JSON.stringify(srcVal) !== JSON.stringify(destVal)) {
          fieldDiffs.push({
            field,
            sourceValue: srcVal,
            destValue: destVal,
          });
        }
      }

      if (fieldDiffs.length > 0) {
        differences.push({
          id: srcProjectId,
          status: 'different',
          resourceType: 'projectSettings',
          fields: fieldDiffs,
        });
      }

      return {
        resourceType: 'projectSettings',
        sourceCount: 1,
        destCount: 1,
        matchingCount: fieldDiffs.length === 0 ? 1 : 0,
        sourceOnlyCount: 0,
        destOnlyCount: 0,
        differentCount: fieldDiffs.length > 0 ? 1 : 0,
        differences,
      };
    }

    return {
      resourceType: 'projectSettings',
      sourceCount: sourceSettings ? 1 : 0,
      destCount: destSettings ? 1 : 0,
      matchingCount: 0,
      sourceOnlyCount: sourceSettings && !destSettings ? 1 : 0,
      destOnlyCount: !sourceSettings && destSettings ? 1 : 0,
      differentCount: 0,
      differences: [],
    };
  }

  /**
   * Validate platforms
   */
  private async validatePlatforms(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'platforms', 0, 0, 'Reading source platforms...');
    const sourceData = await readPlatforms(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'platforms', 0, 0, 'Reading destination platforms...');
    const destData = await readPlatforms(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'platforms', 0, 0, `Comparing ${sourceData.length} platforms...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'platforms'
    );
  }

  /**
   * Validate keys
   */
  private async validateKeys(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'keys', 0, 0, 'Reading source API keys...');
    const sourceDataRaw = await readKeys(this.sourceDb!, srcInternalId);
    const sourceData = decryptKeys(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'keys', 0, 0, 'Reading destination API keys...');
    const destDataRaw = await readKeys(this.destDb!, destInternalId);
    const destData = decryptKeys(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'keys', 0, 0, `Comparing ${sourceData.length} API keys...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'keys'
    );
  }

  /**
   * Validate dev keys
   */
  private async validateDevKeys(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'devKeys', 0, 0, 'Reading source dev keys...');
    const sourceDataRaw = await readDevKeys(this.sourceDb!, srcInternalId);
    const sourceData = decryptKeys(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'devKeys', 0, 0, 'Reading destination dev keys...');
    const destDataRaw = await readDevKeys(this.destDb!, destInternalId);
    const destData = decryptKeys(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'devKeys', 0, 0, `Comparing ${sourceData.length} dev keys...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'devKeys'
    );
  }

  /**
   * Validate webhooks
   */
  private async validateWebhooks(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'webhooks', 0, 0, 'Reading source webhooks...');
    const sourceDataRaw = await readWebhooks(this.sourceDb!, srcInternalId);
    const sourceData = decryptWebhooks(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'webhooks', 0, 0, 'Reading destination webhooks...');
    const destDataRaw = await readWebhooks(this.destDb!, destInternalId);
    const destData = decryptWebhooks(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'webhooks', 0, 0, `Comparing ${sourceData.length} webhooks...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'webhooks'
    );
  }

  /**
   * Validate rules
   */
  private async validateRules(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'rules', 0, 0, 'Reading source rules...');
    const sourceData = await readRules(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'rules', 0, 0, 'Reading destination rules...');
    const destData = await readRules(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'rules', 0, 0, `Comparing ${sourceData.length} rules...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'rules'
    );
  }

  /**
   * Validate functions
   */
  private async validateFunctions(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'functions', 0, 0, 'Reading source functions...');
    const sourceData = await readFunctions(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'functions', 0, 0, 'Reading destination functions...');
    const destData = await readFunctions(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'functions', 0, 0, `Comparing ${sourceData.length} functions...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'functions'
    );
  }

  /**
   * Validate sites
   */
  private async validateSites(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'sites', 0, 0, 'Reading source sites...');
    const sourceData = await readSites(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'sites', 0, 0, 'Reading destination sites...');
    const destData = await readSites(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'sites', 0, 0, `Comparing ${sourceData.length} sites...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'sites'
    );
  }

  /**
   * Validate variables
   */
  private async validateVariables(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'variables', 0, 0, 'Reading source variables...');
    const sourceDataRaw = await readVariables(this.sourceDb!, srcInternalId);
    const sourceData = decryptVariables(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'variables', 0, 0, 'Reading destination variables...');
    const destDataRaw = await readVariables(this.destDb!, destInternalId);
    const destData = decryptVariables(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'variables', 0, 0, `Comparing ${sourceData.length} variables...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'variables'
    );
  }

  /**
   * Validate schedules
   */
  private async validateSchedules(
    srcProjectId: string,
    destProjectId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'schedules', 0, 0, 'Reading source schedules...');
    const sourceDataRaw = await readSchedules(this.sourceDb!, srcProjectId);
    const sourceData = decryptSchedules(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'schedules', 0, 0, 'Reading destination schedules...');
    const destDataRaw = await readSchedules(this.destDb!, destProjectId);
    const destData = decryptSchedules(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'schedules', 0, 0, `Comparing ${sourceData.length} schedules...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'schedules'
    );
  }

  /**
   * Validate stats
   */
  private async validateStats(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'stats', 0, 0, 'Reading source stats...');
    const sourceData = await readStats(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'stats', 0, 0, 'Reading destination stats...');
    const destData = await readStats(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'stats', 0, 0, `Comparing ${sourceData.length} stats...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'stats'
    );
  }

  /**
   * Validate VCS installations
   */
  private async validateInstallations(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'installations', 0, 0, 'Reading source installations...');
    const sourceDataRaw = await readInstallations(this.sourceDb!, srcInternalId);
    const sourceData = decryptInstallations(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'installations', 0, 0, 'Reading destination installations...');
    const destDataRaw = await readInstallations(this.destDb!, destInternalId);
    const destData = decryptInstallations(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'installations', 0, 0, `Comparing ${sourceData.length} installations...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'installations'
    );
  }

  /**
   * Validate repositories
   */
  private async validateRepositories(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'repositories', 0, 0, 'Reading source repositories...');
    const sourceData = await readRepositories(this.sourceDb!, srcInternalId);

    this.reportProgress('reading', 'repositories', 0, 0, 'Reading destination repositories...');
    const destData = await readRepositories(this.destDb!, destInternalId);

    this.reportProgress('comparing', 'repositories', 0, 0, `Comparing ${sourceData.length} repositories...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'repositories'
    );
  }

  /**
   * Validate messaging providers
   */
  private async validateMessagingProviders(
    srcInternalId: string,
    destInternalId: string
  ): Promise<ResourceValidationResult> {
    this.reportProgress('reading', 'messagingProviders', 0, 0, 'Reading source messaging providers...');
    const sourceDataRaw = await readMessagingProviders(this.sourceDb!, srcInternalId);
    const sourceData = decryptMessagingProviders(sourceDataRaw, this.config.source.opensslKey);

    this.reportProgress('reading', 'messagingProviders', 0, 0, 'Reading destination messaging providers...');
    const destDataRaw = await readMessagingProviders(this.destDb!, destInternalId);
    const destData = decryptMessagingProviders(destDataRaw, this.config.destination.opensslKey);

    this.reportProgress('comparing', 'messagingProviders', 0, 0, `Comparing ${sourceData.length} messaging providers...`);
    return compareRecordSets(
      sourceData as unknown as Record<string, unknown>[],
      destData as unknown as Record<string, unknown>[],
      'messagingProviders'
    );
  }

  /**
   * Validate cross-references
   */
  private async validateCrossReferences(
    srcInternalId: string,
    destInternalId: string
  ): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = [];

    this.reportProgress('reading', 'crossReferences', 0, 0, 'Checking cross-references on destination...');

    // Read destination data for cross-reference checks
    const users = await readUsers(this.destDb!, destInternalId, this.config.destination.appwriteVersion);
    const userIds = new Set(users.map(u => String(u._id)));
    const userUids = new Set(users.map(u => u._uid));

    const teams = await readTeams(this.destDb!, destInternalId);
    const teamIds = new Set(teams.map(t => String(t._id)));

    const functions = await readFunctions(this.destDb!, destInternalId);
    const functionIds = new Set(functions.map(f => String(f._id)));

    // Check sessions reference valid users
    const sessions = await readSessions(this.destDb!, destInternalId);
    for (const session of sessions) {
      if (session.userInternalId && !userIds.has(session.userInternalId)) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'sessions',
          recordId: session._uid,
          message: `Session references non-existent user (userInternalId: ${session.userInternalId})`,
        });
      }
    }

    // Check authenticators reference valid users
    const authenticators = await readAuthenticators(this.destDb!, destInternalId);
    for (const auth of authenticators) {
      if (auth.userInternalId && !userIds.has(auth.userInternalId)) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'authenticators',
          recordId: auth._uid,
          message: `Authenticator references non-existent user (userInternalId: ${auth.userInternalId})`,
        });
      }
    }

    // Check memberships reference valid users and teams
    const memberships = await readMemberships(this.destDb!, destInternalId);
    for (const membership of memberships) {
      if (membership.userInternalId && !userIds.has(String(membership.userInternalId))) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'memberships',
          recordId: membership._uid,
          message: `Membership references non-existent user (userInternalId: ${membership.userInternalId})`,
        });
      }
      if (membership.teamInternalId && !teamIds.has(String(membership.teamInternalId))) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'memberships',
          recordId: membership._uid,
          message: `Membership references non-existent team (teamInternalId: ${membership.teamInternalId})`,
        });
      }
    }

    // Check identities reference valid users
    const identities = await readIdentitiesTyped(this.destDb!, destInternalId);
    for (const identity of identities) {
      if (identity.userInternalId && !userIds.has(identity.userInternalId)) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'identities',
          recordId: identity._uid,
          message: `Identity references non-existent user (userInternalId: ${identity.userInternalId})`,
        });
      }
    }

    // Check tokens reference valid users
    const tokens = await readTokensTyped(this.destDb!, destInternalId);
    for (const token of tokens) {
      if (token.userInternalId && !userIds.has(token.userInternalId)) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'tokens',
          recordId: token._uid,
          message: `Token references non-existent user (userInternalId: ${token.userInternalId})`,
        });
      }
    }

    // Check targets reference valid users
    const targets = await readTargetsTyped(this.destDb!, destInternalId);
    for (const target of targets) {
      if (target.userInternalId && !userIds.has(target.userInternalId)) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'targets',
          recordId: target._uid,
          message: `Target references non-existent user (userInternalId: ${target.userInternalId})`,
        });
      }
    }

    // Check challenges reference valid users
    const challenges = await readChallengesTyped(this.destDb!, destInternalId);
    for (const challenge of challenges) {
      if (challenge.userInternalId && !userIds.has(challenge.userInternalId)) {
        issues.push({
          type: 'orphan',
          severity: 'error',
          resource: 'challenges',
          recordId: challenge._uid,
          message: `Challenge references non-existent user (userInternalId: ${challenge.userInternalId})`,
        });
      }
    }

    return {
      checkType: 'crossReferences',
      passed: issues.length === 0,
      issues,
    };
  }

  /**
   * Validate encryption consistency
   */
  private async validateEncryptionConsistency(
    srcInternalId: string,
    destInternalId: string
  ): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = [];

    this.reportProgress('reading', 'encryptionCheck', 0, 0, 'Checking encryption consistency...');

    // Check API keys have encrypted secrets
    const keys = await readKeys(this.destDb!, destInternalId);
    for (const key of keys) {
      const secret = key.secret;
      if (secret && typeof secret === 'string' && secret.length > 0 && !isEncryptedValue(secret)) {
        issues.push({
          type: 'encryption_mismatch',
          severity: 'warning',
          resource: 'keys',
          recordId: key._uid,
          message: 'API key secret appears to be unencrypted',
        });
      }
    }

    // Check dev keys have encrypted secrets
    const devKeys = await readDevKeys(this.destDb!, destInternalId);
    for (const devKey of devKeys) {
      const secret = devKey.secret;
      if (secret && typeof secret === 'string' && secret.length > 0 && !isEncryptedValue(secret)) {
        issues.push({
          type: 'encryption_mismatch',
          severity: 'warning',
          resource: 'devKeys',
          recordId: devKey._uid,
          message: 'Dev key secret appears to be unencrypted',
        });
      }
    }

    // Check webhooks have encrypted signatures
    const webhooks = await readWebhooks(this.destDb!, destInternalId);
    for (const webhook of webhooks) {
      const sigKey = webhook.signatureKey;
      if (sigKey && typeof sigKey === 'string' && sigKey.length > 0 && !isEncryptedValue(sigKey)) {
        issues.push({
          type: 'encryption_mismatch',
          severity: 'warning',
          resource: 'webhooks',
          recordId: webhook._uid,
          message: 'Webhook signature key appears to be unencrypted',
        });
      }
    }

    // Check variables with secret=true have encrypted values
    const variables = await readVariables(this.destDb!, destInternalId);
    for (const variable of variables) {
      const val = variable.value;
      if (variable.secret && val && typeof val === 'string' && val.length > 0 && !isEncryptedValue(val)) {
        issues.push({
          type: 'encryption_mismatch',
          severity: 'warning',
          resource: 'variables',
          recordId: variable._uid,
          message: `Secret variable "${variable.key}" appears to be unencrypted`,
        });
      }
    }

    // Check tokens have encrypted secrets
    const tokens = await readTokensTyped(this.destDb!, destInternalId);
    for (const token of tokens) {
      const secret = token.secret;
      if (secret && typeof secret === 'string' && secret.length > 0 && !isEncryptedValue(secret)) {
        issues.push({
          type: 'encryption_mismatch',
          severity: 'warning',
          resource: 'tokens',
          recordId: token._uid,
          message: 'Token secret appears to be unencrypted',
        });
      }
    }

    // Check authenticators have encrypted data
    const authenticators = await readAuthenticators(this.destDb!, destInternalId);
    for (const auth of authenticators) {
      const data = auth.data;
      if (data && typeof data === 'string' && data.length > 0 && !isEncryptedValue(data)) {
        issues.push({
          type: 'encryption_mismatch',
          severity: 'warning',
          resource: 'authenticators',
          recordId: auth._uid,
          message: 'Authenticator data appears to be unencrypted',
        });
      }
    }

    return {
      checkType: 'encryptionConsistency',
      passed: issues.filter(i => i.severity === 'error').length === 0,
      issues,
    };
  }

  /**
   * Calculate summary from resource results
   */
  private calculateSummary(resources: ResourceValidationResult[]): ValidationSummary {
    const summary: ValidationSummary = {
      totalSourceRecords: 0,
      totalDestRecords: 0,
      totalMatching: 0,
      totalDifferent: 0,
      totalSourceOnly: 0,
      totalDestOnly: 0,
    };

    for (const result of resources) {
      summary.totalSourceRecords += result.sourceCount;
      summary.totalDestRecords += result.destCount;
      summary.totalMatching += result.matchingCount;
      summary.totalDifferent += result.differentCount;
      summary.totalSourceOnly += result.sourceOnlyCount;
      summary.totalDestOnly += result.destOnlyCount;
    }

    return summary;
  }
}
