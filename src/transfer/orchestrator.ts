/**
 * Transfer Orchestrator
 *
 * Coordinates the three-phase transfer process:
 * 1. Schema creation via Appwrite API
 * 2. Data transfer via direct MariaDB
 * 3. File transfer via Appwrite API (with timestamp restoration via DB)
 *
 * SIMPLIFIED: Removed direct storage handlers - files transferred via API
 */

import type {
  TransferConfig,
  IdMapping,
  ProgressCallback,
  ErrorCallback,
  TransferError,
  ResourceTransferDetail,
  TransferCategoryDetail,
  TransferPhase,
} from './types.js';

import { decrypt, isEncryptedValue } from './crypto.js';

import { createConnection, type DatabaseConnection } from './db/connection.js';
import {
  readUsers,
  readSessions,
  readAuthenticators,
  readIdentities,
  readTokens,
  readTargets,
  readChallenges,
  readTeams,
  readMemberships,
  readDocuments,
  readFiles,
  readDocumentPermissions,
  readGenericPermissions,
  getProjectResourceCounts,
  readFunctions,
  readSites,
  readVariables,
  readPlatforms,
  readKeys,
  readDevKeys,
  readWebhooks,
  readRules,
  readInstallations,
  readRepositories,
  readMessagingProviders,
  readProjectSettings,
  readStats,
  readSchedules,
  readAttributeMetadata,
  type ProjectSettingsResult,
} from './db/reader.js';
import {
  writeUsers,
  writeSessions,
  writeAuthenticators,
  writeIdentities,
  writeTokens,
  writeTargets,
  writeChallenges,
  writeTeams,
  writeMemberships,
  writeDocuments,
  writeFileMetadata,
  writePermissions,
  writeFunctions,
  writeSites,
  writeVariables,
  writePlatforms,
  writeKeys,
  writeDevKeys,
  writeWebhooks,
  writeRules,
  writeInstallations,
  writeRepositories,
  writeMessagingProviders,
  writeProjectSettings,
  writeStats,
  writeSchedules,
} from './db/writer.js';
import {
  transformDocument,
  transformUser,
  transformSession,
  validateDocumentBatch,
  getTransformWarnings,
} from './db/transformers.js';
import { discoverSchema, type DiscoveredSchema } from './api/discovery.js';
import { createSchema, createRelationshipAttributes } from './api/schema.js';
import { createStorageClient, transferBucketFiles } from './api/files.js';
import { transferMessaging } from './api/messaging.js';

/**
 * Detailed summary item (simple)
 */
export interface SummaryItem {
  name: string;
  details?: string;
}

/**
 * Detailed transfer summary with per-item tracking for drill-down display
 * Uses TransferCategoryDetail for full navigation support
 */
export interface TransferDetailedSummary {
  // All categories with per-item details
  categories: TransferCategoryDetail[];

  // Legacy simple summaries for backwards compatibility
  projectSettings: {
    oAuthProviders: string[];
    smtpEnabled: boolean;
    services: string[];
    authMethods: string[];
  };
}

/**
 * Helper to create a new category
 */
function createCategory(
  name: string,
  phase: TransferPhase,
  description: string
): TransferCategoryDetail {
  return {
    name,
    phase,
    description,
    total: 0,
    successful: 0,
    skipped: 0,
    failed: 0,
    items: [],
  };
}

/**
 * Helper to add an item to a category
 */
function addCategoryItem(
  category: TransferCategoryDetail,
  item: ResourceTransferDetail
): void {
  category.items.push(item);
  category.total++;
  if (item.status === 'success') category.successful++;
  else if (item.status === 'skipped') category.skipped++;
  else if (item.status === 'failed') category.failed++;
}

/**
 * Transfer result
 */
export interface TransferResult {
  success: boolean;
  phase1: {
    databases: number;
    collections: number;
    attributes: number;
    indexes: number;
    buckets: number;
  };
  phase2: {
    users: number;
    sessions: number;
    authenticators: number;
    identities: number;
    tokens: number;
    targets: number;
    challenges: number;
    teams: number;
    memberships: number;
    documents: number;
    files: number;
    // Functions/Sites/Variables
    functions: number;
    sites: number;
    variables: number;
    // Stats
    stats: number;
    // Schedules
    schedules: number;
    // Project config
    platforms: number;
    keys: number;
    devKeys: number;
    webhooks: number;
    rules: number;
    // VCS
    installations: number;
    repositories: number;
    // Messaging providers
    messagingProviders: number;
    projectSettings: number;
  };
  phase3: {
    filesTransferred: number;
    filesFailed: number;
    filesSkipped: number;
  };
  errors: TransferError[];
  warnings: string[];
  duration: number;
  // Detailed summaries for display
  details: TransferDetailedSummary;
}

/**
 * Initialize empty ID mapping
 */
function createIdMapping(): IdMapping {
  return {
    databases: new Map(),
    collections: new Map(),
    users: new Map(),
    teams: new Map(),
    buckets: new Map(),
    files: new Map(),
    topics: new Map(),
    functions: new Map(),
    sites: new Map(),
    installations: new Map(),
    repositories: new Map(),
    providers: new Map(),
  };
}

/**
 * Main transfer orchestrator
 */
export class TransferOrchestrator {
  private config: TransferConfig;
  private sourceDb: DatabaseConnection | null = null;
  private destDb: DatabaseConnection | null = null;
  private idMapping: IdMapping;
  private schema: DiscoveredSchema | null = null;
  private onProgress: ProgressCallback | undefined;
  private onError: ErrorCallback | undefined;
  private errors: TransferError[] = [];
  private warnings: string[] = [];

  constructor(
    config: TransferConfig,
    onProgress?: ProgressCallback,
    onError?: ErrorCallback
  ) {
    this.config = config;
    this.onProgress = onProgress;
    this.onError = onError;
    this.idMapping = createIdMapping();
  }

  /**
   * Initialize all connections
   */
  async initialize(): Promise<void> {
    // Disable TLS verification if either instance uses self-signed certs
    if (this.config.source.api.selfSigned || this.config.destination.api.selfSigned) {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    }

    // Connect to databases
    this.sourceDb = await createConnection(this.config.source.database);
    this.destDb = await createConnection(this.config.destination.database);

    // Get transformation warnings
    this.warnings = getTransformWarnings(
      this.config.source.appwriteVersion,
      this.config.destination.appwriteVersion
    );
  }

  /**
   * Clean up connections
   */
  async cleanup(): Promise<void> {
    if (this.sourceDb) await this.sourceDb.disconnect();
    if (this.destDb) await this.destDb.disconnect();
  }

  /**
   * Check if any file transfer is enabled
   */
  private shouldTransferFiles(): boolean {
    return this.config.resources.files;
  }

  /**
   * Check if any API schema transfer is enabled
   */
  private shouldTransferSchema(): boolean {
    const r = this.config.resources;
    return r.databases || r.collections || r.attributes || r.indexes || r.buckets;
  }

  /**
   * Check if any data transfer is enabled
   */
  private shouldTransferData(): boolean {
    const r = this.config.resources;
    return r.users || r.sessions || r.teams || r.memberships || r.documents || r.fileMetadata || r.messages ||
      r.functions || r.sites || r.variables || r.stats || r.permissions ||
      r.oAuthProviders || r.projectSettings || r.platforms || r.keys || r.devKeys || r.webhooks || r.rules ||
      r.installations || r.repositories || r.messagingProviders;
  }

  // Category references for easy access during transfer (must be before details)
  private categoryMap: Map<string, TransferCategoryDetail> = new Map();

  // Detailed summary tracking
  private details: TransferDetailedSummary = this.createEmptyDetails();

  private createEmptyDetails(): TransferDetailedSummary {
    // Create all categories upfront
    const categories: TransferCategoryDetail[] = [
      // Schema categories
      createCategory('Databases', 'schema', 'Database structures created via Appwrite API'),
      createCategory('Collections', 'schema', 'Collections with attributes and indexes'),
      createCategory('Buckets', 'schema', 'Storage buckets created via Appwrite API'),
      // User/Auth categories
      createCategory('Users', 'data', 'User accounts transferred via Database'),
      createCategory('Sessions', 'data', 'User sessions transferred via Database'),
      createCategory('Authenticators', 'data', 'MFA/TOTP authenticators'),
      createCategory('Identities', 'data', 'OAuth identities linked to users'),
      createCategory('Tokens', 'data', 'Auth and reset tokens'),
      createCategory('Targets', 'data', 'Messaging targets (push, email, SMS)'),
      createCategory('Challenges', 'data', 'MFA challenges'),
      // Teams
      createCategory('Teams', 'data', 'Teams transferred via Database'),
      createCategory('Memberships', 'data', 'Team memberships'),
      // Content
      createCategory('Documents', 'data', 'Documents per collection'),
      createCategory('File Metadata', 'data', 'File metadata per bucket'),
      // Functions/Sites
      createCategory('Functions', 'data', 'Serverless functions'),
      createCategory('Sites', 'data', 'Static sites'),
      createCategory('Variables', 'data', 'Environment variables'),
      createCategory('Schedules', 'data', 'Cron schedules'),
      // Config
      createCategory('Platforms', 'data', 'Platform configurations (iOS, Android, Web)'),
      createCategory('API Keys', 'data', 'API keys with scopes'),
      createCategory('Dev Keys', 'data', 'Development API keys'),
      createCategory('Webhooks', 'data', 'Project webhooks'),
      createCategory('Rules', 'data', 'Domain routing rules'),
      // VCS
      createCategory('Installations', 'data', 'VCS provider installations'),
      createCategory('Repositories', 'data', 'Git repositories'),
      // Messaging
      createCategory('Messaging Providers', 'data', 'SMS/Email/Push providers'),
      createCategory('Project Settings', 'data', 'OAuth, SMTP, services, auth methods'),
      createCategory('OAuth Providers', 'data', 'Individual OAuth provider configurations'),
      // Stats
      createCategory('Stats', 'data', 'Usage statistics'),
      // Permissions
      createCategory('Permissions', 'data', 'Generic permissions tables (users, sessions, teams, buckets)'),
      // Storage
      createCategory('File Transfers', 'storage', 'File content via Storage API'),
    ];

    // Build category map for quick access
    this.categoryMap.clear();
    for (const cat of categories) {
      this.categoryMap.set(cat.name, cat);
    }

    return {
      categories,
      projectSettings: { oAuthProviders: [], smtpEnabled: false, services: [], authMethods: [] },
    };
  }

  /**
   * Get or create a category by name
   */
  private getCategory(name: string): TransferCategoryDetail {
    let cat = this.categoryMap.get(name);
    if (!cat) {
      cat = createCategory(name, 'data', '');
      this.categoryMap.set(name, cat);
      this.details.categories.push(cat);
    }
    return cat;
  }

  /**
   * Add an item to a category
   */
  private addItem(
    categoryName: string,
    id: string,
    name: string,
    status: 'success' | 'skipped' | 'failed',
    details: Record<string, string | number | boolean | null>,
    warnings?: string[],
    error?: string
  ): void {
    const cat = this.getCategory(categoryName);
    addCategoryItem(cat, { id, name, status, details, warnings, error });
  }

  /**
   * Execute the full transfer
   */
  async execute(): Promise<TransferResult> {
    const startTime = Date.now();
    this.details = this.createEmptyDetails();

    const result: TransferResult = {
      success: false,
      phase1: { databases: 0, collections: 0, attributes: 0, indexes: 0, buckets: 0 },
      phase2: {
        users: 0, sessions: 0, authenticators: 0, identities: 0, tokens: 0, targets: 0, challenges: 0,
        teams: 0, memberships: 0, documents: 0, files: 0,
        functions: 0, sites: 0, variables: 0, stats: 0, schedules: 0,
        platforms: 0, keys: 0, devKeys: 0, webhooks: 0, rules: 0,
        installations: 0, repositories: 0, messagingProviders: 0, projectSettings: 0
      },
      phase3: { filesTransferred: 0, filesFailed: 0, filesSkipped: 0 },
      errors: [],
      warnings: this.warnings,
      duration: 0,
      details: this.details,
    };

    try {
      await this.initialize();

      // Phase 1: Schema via API
      let schemaFailed = false;
      if (this.shouldTransferSchema()) {
        const phase1Result = await this.executePhase1();
        result.phase1 = phase1Result;

        // Check if schema errors occurred - skip remaining phases if so
        const schemaErrors = this.errors.filter(e => e.phase === 'schema');
        if (schemaErrors.length > 0) {
          schemaFailed = true;
          this.errors.push({
            phase: 'schema',
            resource: 'skipped',
            error: new Error(`Data and file transfer skipped: ${schemaErrors.length} schema error(s) occurred. Fix schema issues and retry.`),
            canRetry: false,
          });
        }
      }

      // Phase 2: Data via DB (skip if schema failed)
      if (this.shouldTransferData() && !schemaFailed) {
        const phase2Result = await this.executePhase2();
        result.phase2 = phase2Result;
      }

      // Phase 3: Files via API (skip if schema failed)
      if (this.shouldTransferFiles() && !schemaFailed) {
        const phase3Result = await this.executePhase3();
        result.phase3 = phase3Result;
      }

      result.success = this.errors.length === 0;
    } catch (error) {
      this.errors.push({
        phase: 'schema',
        resource: 'orchestrator',
        error: error instanceof Error ? error : new Error(String(error)),
        canRetry: false,
      });
    } finally {
      await this.cleanup();
    }

    result.errors = this.errors;
    result.duration = Date.now() - startTime;
    result.details = this.details;

    return result;
  }

  /**
   * Phase 1: Schema creation via Appwrite API
   */
  private async executePhase1(): Promise<TransferResult['phase1']> {
    const result = { databases: 0, collections: 0, attributes: 0, indexes: 0, buckets: 0 };

    try {
      this.reportProgress('schema', 'discovery', 0, 0, 'Discovering source schema...');

      // Discover source schema
      this.schema = await discoverSchema(
        this.config.source.api,
        this.config.source.appwriteVersion,
        this.onProgress
      );

      // Filter schema based on resource selection
      const filteredSchema = this.filterSchema(this.schema);

      this.reportProgress('schema', 'creation', 0, 0, 'Creating schema in destination...');

      // Create schema in destination (with modifications if provided)
      try {
        await createSchema(
          this.config.destination.api,
          this.config.destination.appwriteVersion,
          filteredSchema,
          this.idMapping,
          this.onProgress,
          this.config.attributeModifications
        );
      } catch (error) {
        this.recordError('schema', 'schema-creation', error, true);
      }

      // Create relationship attributes after all collections exist
      try {
        await createRelationshipAttributes(
          this.config.destination.api,
          this.config.destination.appwriteVersion,
          filteredSchema,
          this.idMapping
        );
      } catch (error) {
        this.recordError('schema', 'relationships', error, true);
      }

      // Count results
      result.databases = this.idMapping.databases.size;
      result.collections = this.idMapping.collections.size;
      result.buckets = this.idMapping.buckets.size;

      for (const attrs of filteredSchema.attributes.values()) {
        result.attributes += attrs.length;
      }
      for (const idxs of filteredSchema.indexes.values()) {
        result.indexes += idxs.length;
      }

      // Capture detailed summaries using new category-based tracking
      for (const db of filteredSchema.databases) {
        this.addItem('Databases', db.$id, db.name, 'success', {
          id: db.$id,
          enabled: db.enabled ?? true,
        });
      }
      // Collections is a Map<string, DiscoveredCollection[]>
      for (const [dbId, collections] of filteredSchema.collections) {
        for (const coll of collections) {
          const collKey = `${dbId}:${coll.$id}`;
          const attrs = filteredSchema.attributes.get(collKey) || [];
          const idxs = filteredSchema.indexes.get(collKey) || [];
          this.addItem('Collections', coll.$id, coll.name, 'success', {
            id: coll.$id,
            databaseId: dbId,
            attributes: attrs.length,
            indexes: idxs.length,
            documentSecurity: coll.documentSecurity ?? false,
            enabled: coll.enabled ?? true,
          });
        }
      }
      for (const bucket of filteredSchema.buckets) {
        this.addItem('Buckets', bucket.$id, bucket.name, 'success', {
          id: bucket.$id,
          maximumFileSize: bucket.maximumFileSize,
          maximumFileSizeMB: Math.round(bucket.maximumFileSize / 1024 / 1024),
          fileSecurity: bucket.fileSecurity,
          encryption: bucket.encryption ?? false,
          antivirus: bucket.antivirus ?? false,
        });
      }
    } catch (error) {
      this.recordError('schema', 'discovery', error, false);
    }

    return result;
  }

  /**
   * Helper to record errors without throwing
   */
  private recordError(
    phase: 'schema' | 'data' | 'storage',
    resource: string,
    error: unknown,
    canRetry: boolean,
    resourceId?: string
  ): void {
    const err = error instanceof Error ? error : new Error(String(error));
    this.errors.push({
      phase,
      resource,
      resourceId,
      error: err,
      canRetry,
    });
    // Report error through callback if available
    if (this.onError) {
      this.onError({
        phase,
        resource,
        resourceId,
        error: err,
        canRetry,
      });
    }
  }

  /**
   * Filter schema based on resource selection
   */
  private filterSchema(schema: DiscoveredSchema): DiscoveredSchema {
    const r = this.config.resources;

    return {
      databases: r.databases ? schema.databases : [],
      collections: r.collections ? schema.collections : new Map(),
      attributes: r.attributes ? schema.attributes : new Map(),
      indexes: r.indexes ? schema.indexes : new Map(),
      buckets: r.buckets ? schema.buckets : [],
      functions: [],  // Functions not transferred
      deployments: new Map(),  // Deployments not transferred
    };
  }

  /**
   * Phase 2: Data transfer via direct MariaDB
   */
  private async executePhase2(): Promise<TransferResult['phase2']> {
    const result = {
      users: 0, sessions: 0, authenticators: 0, identities: 0, tokens: 0, targets: 0, challenges: 0,
      teams: 0, memberships: 0, documents: 0, files: 0,
      functions: 0, sites: 0, variables: 0, stats: 0, schedules: 0,
      platforms: 0, keys: 0, devKeys: 0, webhooks: 0, rules: 0,
      installations: 0, repositories: 0, messagingProviders: 0, projectSettings: 0
    };

    if (!this.sourceDb || !this.destDb) {
      throw new Error('Database connections not initialized');
    }

    const srcProjectId = this.config.source.api.projectId;
    const destProjectId = this.config.destination.api.projectId;
    const r = this.config.resources;
    const transformOpts = {
      sourceVersion: this.config.source.appwriteVersion,
      destVersion: this.config.destination.appwriteVersion,
      preserveTimestamps: this.config.preserveTimestamps,
    };

    // Find project internal IDs (needed for table names)
    const srcProjects = await this.sourceDb.listProjects();
    const srcProject = srcProjects.find(p => p.id === srcProjectId);
    if (!srcProject) {
      throw new Error(`Project ${srcProjectId} not found in source database`);
    }

    const destProjects = await this.destDb.listProjects();
    const destProject = destProjects.find(p => p.id === destProjectId);
    if (!destProject) {
      throw new Error(`Project ${destProjectId} not found in destination database`);
    }

    const srcInternalId = srcProject.internalId;
    const destInternalId = destProject.internalId;

    // Get database internal ID mappings (API ID -> internal ID)
    const srcDbInternalIds = await this.sourceDb.getDatabaseInternalIds(srcInternalId);
    const destDbInternalIds = await this.destDb.getDatabaseInternalIds(destInternalId);

    // Transfer users
    if (r.users) {
      try {
        this.reportProgress('data', 'users', 0, 0, 'Reading users...');

        const users = await readUsers(this.sourceDb, srcInternalId, this.config.source.appwriteVersion, this.onProgress);

        // Transform users
        const transformedUsers = users.map(u => {
          const { data, warnings, errors } = transformUser(u, transformOpts);
          this.warnings.push(...warnings);
          if (errors.length > 0) {
            this.recordError('data', 'users', new Error(errors.join('; ')), false, u._uid);
          }
          return data;
        }).filter((_, i) => {
          // Filter out users with errors
          return !this.errors.some(e => e.resourceId === users[i]._uid);
        });

        this.reportProgress('data', 'users', 0, transformedUsers.length, 'Writing users...');

        await writeUsers(
          this.destDb,
          destInternalId,
          transformedUsers,
          this.idMapping,
          this.config.conflictResolution,
          this.config.destination.appwriteVersion,
          this.config.crypto,
          this.onProgress
        );

        result.users = transformedUsers.length;

        // Capture user details using category-based tracking
        for (const user of transformedUsers) {
          this.addItem('Users', user._uid, user.email || user.name || user._uid, 'success', {
            id: user._uid,
            email: user.email || null,
            name: user.name || null,
            phone: user.phone || null,
            mfa: user.mfa ?? false,
            status: user.status ?? true,
            emailVerification: user.emailVerification ?? false,
            phoneVerification: user.phoneVerification ?? false,
            labels: Array.isArray(user.labels) ? user.labels.length : 0,
          });
        }
      } catch (error) {
        this.recordError('data', 'users', error, true);
      }

      // Transfer authenticators (TOTP/MFA data - depends on users)
      if (r.authenticators) {
        try {
          this.reportProgress('data', 'authenticators', 0, 0, 'Reading authenticators...');

          const authenticators = await readAuthenticators(this.sourceDb, srcInternalId, this.onProgress);

          if (authenticators.length > 0) {
            this.reportProgress('data', 'authenticators', 0, authenticators.length, 'Writing authenticators...');

            await writeAuthenticators(
              this.destDb,
              destInternalId,
              authenticators,
              this.idMapping,
              this.config.conflictResolution,
              this.config.crypto,
              this.onProgress
            );

            result.authenticators = authenticators.length;

            // Capture authenticator details
            for (const auth of authenticators) {
              this.addItem('Authenticators', auth._uid, auth._uid, 'success', {
                id: auth._uid,
                userId: auth.userInternalId || null,
                type: auth.type || 'totp',
              });
            }
          }
        } catch (error) {
          this.recordError('data', 'authenticators', error, true);
        }
      }

      // Transfer identities (OAuth providers - depends on users)
      if (r.identities) {
        try {
          this.reportProgress('data', 'identities', 0, 0, 'Reading identities...');

          const identities = await readIdentities(this.sourceDb, srcInternalId, this.onProgress);

          if (identities.length > 0) {
            this.reportProgress('data', 'identities', 0, identities.length, 'Writing identities...');

            await writeIdentities(
              this.destDb,
              destInternalId,
              identities,
              this.idMapping,
              this.config.conflictResolution,
              this.config.crypto,
              this.onProgress
            );

            result.identities = identities.length;

            // Capture identity details
            for (const identity of identities) {
              const provider = typeof identity.provider === 'string' ? identity.provider : 'unknown';
              this.addItem('Identities', identity._uid, provider || identity._uid, 'success', {
                id: identity._uid,
                userId: typeof identity.userId === 'string' ? identity.userId : null,
                provider,
                providerUid: typeof identity.providerUid === 'string' ? identity.providerUid : null,
                providerEmail: typeof identity.providerEmail === 'string' ? identity.providerEmail : null,
              });
            }
          }
        } catch (error) {
          this.recordError('data', 'identities', error, true);
        }
      }

      // Transfer tokens (auth/reset tokens - depends on users)
      if (r.tokens) {
        try {
          this.reportProgress('data', 'tokens', 0, 0, 'Reading tokens...');

          const tokens = await readTokens(this.sourceDb, srcInternalId, this.onProgress);

          if (tokens.length > 0) {
            this.reportProgress('data', 'tokens', 0, tokens.length, 'Writing tokens...');

            await writeTokens(
              this.destDb,
              destInternalId,
              tokens,
              this.idMapping,
              this.config.conflictResolution,
              this.config.crypto,
              this.onProgress
            );

            result.tokens = tokens.length;

            // Capture token details
            for (const token of tokens) {
              const tokenTypeNames: Record<number, string> = {
                0: 'verification',
                1: 'recovery',
                2: 'magic-url',
                3: 'invite',
                4: 'phone',
                5: 'oauth2',
              };
              const tokenType = typeof token.type === 'number' ? token.type : 0;
              const tokenTypeName = tokenTypeNames[tokenType] || 'unknown';
              this.addItem('Tokens', token._uid, tokenTypeName, 'success', {
                id: token._uid,
                userId: typeof token.userId === 'string' ? token.userId : null,
                type: tokenType,
                typeName: tokenTypeName,
                expire: token.expire instanceof Date ? token.expire.toISOString() : null,
              });
            }
          }
        } catch (error) {
          this.recordError('data', 'tokens', error, true);
        }
      }

      // Transfer targets (messaging targets - depends on users)
      if (r.targets) {
        try {
          this.reportProgress('data', 'targets', 0, 0, 'Reading targets...');

          const targets = await readTargets(this.sourceDb, srcInternalId, this.onProgress);

          if (targets.length > 0) {
            this.reportProgress('data', 'targets', 0, targets.length, 'Writing targets...');

            await writeTargets(
              this.destDb,
              destInternalId,
              targets,
              this.idMapping,
              this.config.conflictResolution,
              this.onProgress
            );

            result.targets = targets.length;

            // Capture target details
            for (const target of targets) {
              const targetName = typeof target.name === 'string' ? target.name :
                                 (typeof target.identifier === 'string' ? target.identifier : target._uid);
              this.addItem('Targets', target._uid, targetName, 'success', {
                id: target._uid,
                userId: typeof target.userId === 'string' ? target.userId : null,
                providerType: typeof target.providerType === 'string' ? target.providerType : null,
                identifier: typeof target.identifier === 'string' ? target.identifier : null,
                expired: typeof target.expired === 'boolean' ? target.expired : false,
              });
            }
          }
        } catch (error) {
          this.recordError('data', 'targets', error, true);
        }
      }

      // Transfer challenges (MFA challenges - depends on users)
      if (r.challenges) {
        try {
          this.reportProgress('data', 'challenges', 0, 0, 'Reading challenges...');

          const challenges = await readChallenges(this.sourceDb, srcInternalId, this.onProgress);

          if (challenges.length > 0) {
            this.reportProgress('data', 'challenges', 0, challenges.length, 'Writing challenges...');

            await writeChallenges(
              this.destDb,
              destInternalId,
              challenges,
              this.idMapping,
              this.config.conflictResolution,
              this.config.crypto,
              this.onProgress
            );

            result.challenges = challenges.length;

            // Capture challenge details
            for (const challenge of challenges) {
              const challengeType = typeof challenge.type === 'string' ? challenge.type : 'unknown';
              this.addItem('Challenges', challenge._uid, challengeType, 'success', {
                id: challenge._uid,
                userId: typeof challenge.userId === 'string' ? challenge.userId : null,
                type: challengeType,
                expire: challenge.expire instanceof Date ? challenge.expire.toISOString() : null,
              });
            }
          }
        } catch (error) {
          this.recordError('data', 'challenges', error, true);
        }
      }
    }

    // Transfer sessions (depends on users)
    if (r.sessions && r.users) {
      try {
        this.reportProgress('data', 'sessions', 0, 0, 'Reading sessions...');

        const sessions = await readSessions(this.sourceDb, srcInternalId, this.onProgress);

        // Transform sessions
        const transformedSessions = sessions.map(s => {
          const { data, warnings, errors } = transformSession(s, transformOpts);
          this.warnings.push(...warnings);
          if (errors.length > 0) {
            this.recordError('data', 'sessions', new Error(errors.join('; ')), false, s._uid);
          }
          return data;
        });

        await writeSessions(
          this.destDb,
          destInternalId,
          transformedSessions,
          this.idMapping,
          this.config.conflictResolution,
          this.config.crypto,
          this.onProgress
        );

        result.sessions = transformedSessions.length;

        // Capture session details
        for (const session of transformedSessions) {
          this.addItem('Sessions', session._uid, session.provider || session._uid, 'success', {
            id: session._uid,
            userId: session.userId || null,
            provider: session.provider || 'email',
            expire: session.expire instanceof Date ? session.expire.toISOString() : session.expire || null,
            countryCode: session.countryCode || null,
          });
        }
      } catch (error) {
        this.recordError('data', 'sessions', error, true);
      }
    }

    // Transfer teams
    if (r.teams) {
      try {
        this.reportProgress('data', 'teams', 0, 0, 'Reading teams...');

        const teams = await readTeams(this.sourceDb, srcInternalId, this.onProgress);

        await writeTeams(
          this.destDb,
          destInternalId,
          teams,
          this.idMapping,
          this.config.conflictResolution,
          this.onProgress
        );

        result.teams = teams.length;

        // Capture team details using category-based tracking
        for (const team of teams) {
          const teamName = typeof team.name === 'string' ? team.name : String(team._uid);
          const teamTotal = typeof team.total === 'number' ? team.total : 0;
          this.addItem('Teams', team._uid, teamName, 'success', {
            id: team._uid,
            name: teamName,
            total: teamTotal,
          });
        }
      } catch (error) {
        this.recordError('data', 'teams', error, true);
      }
    }

    // Transfer memberships (depends on users and teams)
    if (r.memberships && r.users && r.teams) {
      try {
        this.reportProgress('data', 'memberships', 0, 0, 'Reading memberships...');

        const memberships = await readMemberships(this.sourceDb, srcInternalId, this.onProgress);

        await writeMemberships(
          this.destDb,
          destInternalId,
          memberships,
          this.idMapping,
          this.config.conflictResolution,
          this.config.crypto,
          this.onProgress
        );

        result.memberships = memberships.length;

        // Capture membership details (memberships use DocumentData structure)
        for (const membership of memberships) {
          const roles = Array.isArray(membership.roles) ? membership.roles as string[] : [];
          const userId = typeof membership.userId === 'string' ? membership.userId : null;
          const teamId = typeof membership.teamId === 'string' ? membership.teamId : null;
          const confirm = typeof membership.confirm === 'boolean' ? membership.confirm : false;
          this.addItem('Memberships', membership._uid, membership._uid, 'success', {
            id: membership._uid,
            userId,
            teamId,
            roles: roles.join(', ') || 'member',
            confirm,
          });
        }
      } catch (error) {
        this.recordError('data', 'memberships', error, true);
      }
    }

    // Transfer documents for each collection
    if (r.documents && this.schema) {
      for (const [dbId, collections] of this.schema.collections) {
        try {
          const destDbApiId = this.idMapping.databases.get(dbId);
          if (!destDbApiId) continue;

          // Get source database internal ID from mapping
          const srcDbInternalId = srcDbInternalIds.get(dbId);
          if (!srcDbInternalId) {
            this.warnings.push(`Database ${dbId} not found in source databases table`);
            continue;
          }

          // Get destination database internal ID
          const destDbInternalId = destDbInternalIds.get(destDbApiId);
          if (!destDbInternalId) {
            this.warnings.push(`Database ${destDbApiId} not found in destination databases table`);
            continue;
          }

          // Get collection internal IDs for this database
          const srcCollInternalIds = await this.sourceDb.getCollectionInternalIds(srcInternalId, srcDbInternalId);
          const destCollInternalIds = await this.destDb.getCollectionInternalIds(destInternalId, destDbInternalId);

          for (const coll of collections) {
            try {
              const collKey = `${dbId}:${coll.$id}`;
              const destCollMapping = this.idMapping.collections.get(collKey);
              if (!destCollMapping) continue;

              const [, destCollApiId] = destCollMapping.split(':');

              // Get source collection internal ID
              const srcCollInternalId = srcCollInternalIds.get(coll.$id);
              if (!srcCollInternalId) {
                this.warnings.push(`Collection ${coll.$id} not found in source collections table`);
                continue;
              }

              // Get destination collection internal ID
              const destCollInternalId = destCollInternalIds.get(destCollApiId);
              if (!destCollInternalId) {
                this.warnings.push(`Collection ${destCollApiId} not found in destination collections table`);
                continue;
              }

              this.reportProgress('data', `documents:${coll.name}`, 0, 0, `Reading ${coll.name}...`);

              const srcDocs = await readDocuments(
                this.sourceDb,
                srcInternalId,
                srcDbInternalId,
                srcCollInternalId,
                this.onProgress
              );

              // Validate batch
              const validation = validateDocumentBatch(srcDocs, transformOpts);
              if (!validation.valid) {
                this.warnings.push(...validation.errors);
              }

              // Get destination table info
              // Table pattern: _{projectInternalId}_database_{databaseInternalId}_collection_{collectionInternalId}
              const destTableName = `_${destInternalId}_database_${destDbInternalId}_collection_${destCollInternalId}`;
              const destColumns = await this.destDb.getTableColumns(destTableName);

              // Get encrypted attributes for this collection (for re-encryption if keys differ)
              const encryptedAttrs = await readAttributeMetadata(
                this.sourceDb,
                srcInternalId,
                srcDbInternalId,
                srcCollInternalId
              );

              // Write documents (with re-encryption of encrypted attributes if crypto config provided)
              // Also pass collectionKey and modifications for type/encryption transformations
              const docIdMap = await writeDocuments(
                this.destDb,
                destTableName,
                srcDocs,
                destColumns,
                this.config.conflictResolution,
                encryptedAttrs.size > 0 ? encryptedAttrs : undefined,
                this.config.crypto,
                this.onProgress,
                coll.name,
                collKey,  // Collection key for modifications lookup (dbId:collId)
                this.config.attributeModifications
              );

              result.documents += srcDocs.length;

              // Capture document details using category-based tracking
              // Add summary item for the collection
              this.addItem('Documents', `${dbId}:${coll.$id}`, `${coll.name}`, 'success', {
                collection: coll.name,
                collectionId: coll.$id,
                databaseId: dbId,
                count: srcDocs.length,
              });

              // Transfer permissions
              try {
                const srcPerms = await readDocumentPermissions(
                  this.sourceDb,
                  srcInternalId,
                  srcDbInternalId,
                  srcCollInternalId
                );

                if (srcPerms.length > 0) {
                  await writePermissions(
                    this.destDb,
                    `${destTableName}_perms`,
                    srcPerms,
                    docIdMap
                  );
                }
              } catch (permError) {
                this.recordError('data', `documents:${coll.name}:permissions`, permError, true, coll.$id);
              }
            } catch (collError) {
              this.recordError('data', `documents:${coll.name}`, collError, true, coll.$id);
            }
          }
        } catch (dbError) {
          this.recordError('data', `documents:${dbId}`, dbError, true, dbId);
        }
      }
    }

    // Transfer file metadata
    if (r.fileMetadata && this.schema) {
      for (const bucket of this.schema.buckets) {
        try {
          const destBucketId = this.idMapping.buckets.get(bucket.$id);
          if (!destBucketId) continue;

          this.reportProgress('data', `files:${bucket.name}`, 0, 0, `Reading file metadata for ${bucket.name}...`);

          // Find bucket internal ID from tables
          const srcTables = await this.sourceDb.listProjectTables(srcInternalId);
          const bucketTable = srcTables.find(t => t.includes(`_bucket_`) && t.includes(bucket.$id));

          if (!bucketTable) continue;

          // Extract internal ID from table name
          const parts = bucketTable.split('_bucket_');
          const srcBucketInternalId = parts[1];

          const files = await readFiles(
            this.sourceDb,
            srcInternalId,
            srcBucketInternalId,
            this.onProgress
          );

          // Find dest bucket internal ID
          const destTables = await this.destDb.listProjectTables(destInternalId);
          const destBucketTable = destTables.find(t => t.includes(`_bucket_`) && t.includes(destBucketId));

          if (!destBucketTable) continue;

          const destParts = destBucketTable.split('_bucket_');
          const destBucketInternalId = destParts[1];

          await writeFileMetadata(
            this.destDb,
            destInternalId,
            srcBucketInternalId,
            destBucketInternalId,
            files,
            this.idMapping,
            this.config.conflictResolution,
            this.onProgress
          );

          result.files += files.length;

          // Capture file metadata details using category-based tracking
          const totalSize = files.reduce((sum, f) => {
            const size = typeof f.sizeOriginal === 'number' ? f.sizeOriginal : 0;
            return sum + size;
          }, 0);
          this.addItem('File Metadata', bucket.$id, bucket.name, 'success', {
            bucket: bucket.name,
            bucketId: bucket.$id,
            fileCount: files.length,
            totalSizeBytes: totalSize,
            totalSizeMB: Math.round(totalSize / 1024 / 1024 * 100) / 100,
          });
        } catch (error) {
          this.recordError('data', `files:${bucket.name}`, error, true, bucket.$id);
        }
      }
    }

    // Transfer messaging
    if (r.messages) {
      try {
        this.reportProgress('data', 'messages', 0, 0, 'Transferring messaging data...');

        const messagingResult = await transferMessaging(
          this.sourceDb,
          this.destDb,
          srcInternalId,
          destInternalId,
          this.idMapping,
          this.config.conflictResolution,
          this.onProgress
        );

        // Add to result (we don't have a dedicated field, log it as a warning for now)
        if (messagingResult.topics > 0 || messagingResult.subscribers > 0 || messagingResult.messages > 0) {
          this.warnings.push(
            `Transferred messaging: ${messagingResult.topics} topics, ${messagingResult.subscribers} subscribers, ${messagingResult.messages} messages`
          );
        }
      } catch (error) {
        this.recordError('data', 'messages', error, true);
      }
    }

    // Transfer VCS installations FIRST (before functions/sites that depend on them)
    if (r.installations) {
      try {
        this.reportProgress('data', 'installations', 0, 0, 'Reading VCS installations...');
        const installations = await readInstallations(this.sourceDb, srcInternalId, this.onProgress);
        if (installations.length > 0) {
          this.reportProgress('data', 'installations', 0, installations.length, 'Writing installations...');
          await writeInstallations(this.destDb, destInternalId, destProjectId, installations, this.idMapping, this.config.conflictResolution, this.config.crypto, this.onProgress);
          result.installations = installations.length;

          // Capture installation details
          for (const installation of installations) {
            this.addItem('Installations', installation._uid, installation.provider || installation._uid, 'success', {
              id: installation._uid,
              provider: installation.provider || null,
              organization: installation.organization || null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'installations', error, true);
      }
    }

    // Transfer Git repositories (depends on installations)
    if (r.repositories) {
      try {
        this.reportProgress('data', 'repositories', 0, 0, 'Reading Git repositories...');
        const repositories = await readRepositories(this.sourceDb, srcInternalId, this.onProgress);
        if (repositories.length > 0) {
          this.reportProgress('data', 'repositories', 0, repositories.length, 'Writing repositories...');
          await writeRepositories(this.destDb, destInternalId, destProjectId, repositories, this.idMapping, this.config.conflictResolution, this.onProgress);
          result.repositories = repositories.length;

          // Capture repository details
          for (const repo of repositories) {
            this.addItem('Repositories', repo._uid, repo.providerRepositoryId || repo._uid, 'success', {
              id: repo._uid,
              resourceType: repo.resourceType || null,
              resourceId: repo.resourceId || null,
              providerRepositoryId: repo.providerRepositoryId || null,
              installationId: repo.installationId || null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'repositories', error, true);
      }
    }

    // Transfer functions (depends on installations/repositories)
    if (r.functions) {
      try {
        this.reportProgress('data', 'functions', 0, 0, 'Reading functions...');
        const functions = await readFunctions(this.sourceDb, srcInternalId, this.onProgress);
        if (functions.length > 0) {
          this.reportProgress('data', 'functions', 0, functions.length, 'Writing functions...');
          await writeFunctions(this.destDb, destInternalId, functions, this.idMapping, this.config.conflictResolution, this.onProgress);
          result.functions = functions.length;

          // Capture function details using category-based tracking
          for (const fn of functions) {
            const execute = Array.isArray(fn.execute) ? fn.execute.join(', ') : (fn.execute || null);
            this.addItem('Functions', fn._uid, fn.name || fn._uid, 'success', {
              id: fn._uid,
              name: fn.name || null,
              runtime: fn.runtime || 'unknown',
              entrypoint: fn.entrypoint || null,
              enabled: fn.enabled ?? true,
              execute,
              timeout: fn.timeout ?? 15,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'functions', error, true);
      }
    }

    // Transfer sites (depends on installations/repositories)
    if (r.sites) {
      try {
        this.reportProgress('data', 'sites', 0, 0, 'Reading sites...');
        const sites = await readSites(this.sourceDb, srcInternalId, this.onProgress);
        if (sites.length > 0) {
          this.reportProgress('data', 'sites', 0, sites.length, 'Writing sites...');
          const sitesWritten = await writeSites(this.destDb, destInternalId, sites, this.idMapping, this.config.conflictResolution, this.onProgress);
          result.sites = sitesWritten;

          // Capture site details using category-based tracking
          for (const site of sites) {
            this.addItem('Sites', site._uid, site.name || site._uid, 'success', {
              id: site._uid,
              name: site.name || null,
              framework: site.framework || 'Static site',
              buildCommand: site.buildCommand || null,
              installCommand: site.installCommand || null,
              outputDirectory: site.outputDirectory || null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'sites', error, true);
      }
    }

    // Transfer variables (depends on functions/sites)
    if (r.variables) {
      try {
        this.reportProgress('data', 'variables', 0, 0, 'Reading variables...');
        const variables = await readVariables(this.sourceDb, srcInternalId, this.onProgress);
        if (variables.length > 0) {
          this.reportProgress('data', 'variables', 0, variables.length, 'Writing variables...');
          await writeVariables(this.destDb, destInternalId, variables, this.idMapping, this.config.conflictResolution, this.config.crypto, this.onProgress);
          result.variables = variables.length;

          // Capture variable details with decrypted values
          for (const variable of variables) {
            // Decrypt value if we have the source key
            let decryptedValue: string | null = null;
            if (variable.value && this.config.crypto?.sourceKey) {
              if (isEncryptedValue(variable.value)) {
                decryptedValue = decrypt(variable.value, this.config.crypto.sourceKey);
              } else {
                decryptedValue = variable.value; // Not encrypted
              }
            }

            this.addItem('Variables', variable._uid, variable.key || variable._uid, 'success', {
              id: variable._uid,
              key: variable.key || null,
              value: decryptedValue || '(encrypted - no key)',
              secret: variable.secret ?? false,
              resourceType: variable.resourceType || null,
              resourceId: variable.resourceId || null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'variables', error, true);
      }
    }

    // Transfer stats (usage statistics)
    if (r.stats) {
      try {
        this.reportProgress('data', 'stats', 0, 0, 'Reading stats...');
        const stats = await readStats(this.sourceDb, srcInternalId, this.onProgress);
        if (stats.length > 0) {
          this.reportProgress('data', 'stats', 0, stats.length, 'Writing stats...');
          await writeStats(this.destDb, destInternalId, stats, this.config.conflictResolution, this.onProgress);
          result.stats = stats.length;

          // Capture stats summary (group by metric)
          const metricCounts = new Map<string, number>();
          for (const stat of stats) {
            const metric = stat.metric || 'unknown';
            metricCounts.set(metric, (metricCounts.get(metric) || 0) + 1);
          }
          for (const [metric, count] of metricCounts) {
            this.addItem('Stats', metric, metric, 'success', {
              metric,
              dataPoints: count,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'stats', error, true);
      }
    }

    // Transfer schedules (cron schedules for functions/messages)
    if (r.schedules) {
      try {
        this.reportProgress('data', 'schedules', 0, 0, 'Reading schedules...');
        const schedules = await readSchedules(this.sourceDb, srcProjectId, this.onProgress);
        if (schedules.length > 0) {
          this.reportProgress('data', 'schedules', 0, schedules.length, 'Writing schedules...');
          const written = await writeSchedules(
            this.destDb,
            destProjectId,
            schedules,
            this.idMapping,
            this.config.conflictResolution,
            this.config.crypto || null,
            this.onProgress
          );
          result.schedules = written;

          // Capture schedule details
          for (const schedule of schedules) {
            this.addItem('Schedules', schedule._uid, schedule.schedule || schedule._uid, 'success', {
              id: schedule._uid,
              schedule: schedule.schedule || null,
              resourceType: schedule.resourceType || null,
              resourceId: schedule.resourceId || null,
              active: schedule.active ?? true,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'schedules', error, true);
      }
    }

    // Transfer platforms
    if (r.platforms) {
      try {
        this.reportProgress('data', 'platforms', 0, 0, 'Reading platforms...');
        const platforms = await readPlatforms(this.sourceDb, srcInternalId, this.onProgress);
        if (platforms.length > 0) {
          this.reportProgress('data', 'platforms', 0, platforms.length, 'Writing platforms...');
          await writePlatforms(this.destDb, destInternalId, destProjectId, platforms, this.config.conflictResolution, this.onProgress);
          result.platforms = platforms.length;

          // Capture platform details using category-based tracking
          const typeMap: Record<string, string> = {
            'web': 'Web',
            'flutter-web': 'Flutter Web',
            'flutter-ios': 'Flutter iOS',
            'flutter-android': 'Flutter Android',
            'flutter-linux': 'Flutter Linux',
            'flutter-macos': 'Flutter macOS',
            'flutter-windows': 'Flutter Windows',
            'apple-ios': 'iOS',
            'apple-macos': 'macOS',
            'apple-watchos': 'watchOS',
            'apple-tvos': 'tvOS',
            'android': 'Android',
            'unity': 'Unity',
          };
          for (const platform of platforms) {
            this.addItem('Platforms', platform._uid, platform.name || platform._uid, 'success', {
              id: platform._uid,
              name: platform.name || null,
              type: platform.type,
              typeLabel: typeMap[platform.type] || platform.type,
              hostname: platform.hostname || null,
              key: platform.key || null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'platforms', error, true);
      }
    }

    // Transfer API keys
    if (r.keys) {
      try {
        this.reportProgress('data', 'keys', 0, 0, 'Reading API keys...');
        const keys = await readKeys(this.sourceDb, srcInternalId, this.onProgress);
        if (keys.length > 0) {
          this.reportProgress('data', 'keys', 0, keys.length, 'Writing API keys...');
          await writeKeys(this.destDb, destInternalId, destProjectId, keys, this.config.conflictResolution, this.config.crypto, this.onProgress);
          result.keys = keys.length;

          // Capture API key details using category-based tracking
          for (const key of keys) {
            const scopes = Array.isArray(key.scopes) ? key.scopes : [];
            this.addItem('API Keys', key._uid, key.name || key._uid, 'success', {
              id: key._uid,
              name: key.name || null,
              scopeCount: scopes.length,
              scopes: scopes.slice(0, 10).join(', ') + (scopes.length > 10 ? '...' : ''),
              expire: key.expire ? key.expire.toISOString() : null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'keys', error, true);
      }
    }

    // Transfer dev API keys
    if (r.devKeys) {
      try {
        this.reportProgress('data', 'devKeys', 0, 0, 'Reading dev API keys...');
        const devKeys = await readDevKeys(this.sourceDb, srcInternalId, this.onProgress);
        if (devKeys.length > 0) {
          this.reportProgress('data', 'devKeys', 0, devKeys.length, 'Writing dev API keys...');
          await writeDevKeys(this.destDb, destInternalId, destProjectId, devKeys, this.config.conflictResolution, this.config.crypto, this.onProgress);
          result.devKeys = devKeys.length;

          // Capture dev key details
          for (const key of devKeys) {
            const sdks = Array.isArray(key.sdks) ? key.sdks : [];
            this.addItem('Dev Keys', key._uid, key.name || key._uid, 'success', {
              id: key._uid,
              name: key.name || null,
              sdks: sdks.join(', ') || 'None',
              expire: key.expire ? key.expire.toISOString() : null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'devKeys', error, true);
      }
    }

    // Transfer webhooks
    if (r.webhooks) {
      try {
        this.reportProgress('data', 'webhooks', 0, 0, 'Reading webhooks...');
        const webhooks = await readWebhooks(this.sourceDb, srcInternalId, this.onProgress);
        if (webhooks.length > 0) {
          this.reportProgress('data', 'webhooks', 0, webhooks.length, 'Writing webhooks...');
          await writeWebhooks(this.destDb, destInternalId, destProjectId, webhooks, this.config.conflictResolution, this.config.crypto, this.onProgress);
          result.webhooks = webhooks.length;

          // Capture webhook details using category-based tracking
          for (const webhook of webhooks) {
            const events = Array.isArray(webhook.events) ? webhook.events : [];
            this.addItem('Webhooks', webhook._uid, webhook.name || webhook._uid, 'success', {
              id: webhook._uid,
              name: webhook.name || null,
              url: webhook.url || null,
              eventCount: events.length,
              events: events.slice(0, 5).join(', ') + (events.length > 5 ? '...' : ''),
              enabled: webhook.enabled ?? true,
              security: webhook.security ?? false,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'webhooks', error, true);
      }
    }

    // Transfer domain rules
    if (r.rules) {
      try {
        this.reportProgress('data', 'rules', 0, 0, 'Reading domain rules...');
        const rules = await readRules(this.sourceDb, srcInternalId, this.onProgress);
        if (rules.length > 0) {
          this.reportProgress('data', 'rules', 0, rules.length, 'Writing domain rules...');
          await writeRules(this.destDb, destInternalId, destProjectId, rules, this.idMapping, this.config.conflictResolution, this.onProgress);
          result.rules = rules.length;

          // Capture rule details
          for (const rule of rules) {
            this.addItem('Rules', rule._uid, rule.domain || rule._uid, 'success', {
              id: rule._uid,
              domain: rule.domain || null,
              type: rule.type || null,
              deploymentResourceType: rule.deploymentResourceType || null,
              deploymentResourceId: rule.deploymentResourceId || null,
              status: rule.status || null,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'rules', error, true);
      }
    }

    // Transfer messaging providers
    if (r.messagingProviders) {
      try {
        this.reportProgress('data', 'messagingProviders', 0, 0, 'Reading messaging providers...');
        const providers = await readMessagingProviders(this.sourceDb, srcInternalId, this.onProgress);
        if (providers.length > 0) {
          this.reportProgress('data', 'messagingProviders', 0, providers.length, 'Writing messaging providers...');
          await writeMessagingProviders(this.destDb, destInternalId, providers, this.idMapping, this.config.conflictResolution, this.config.crypto, this.onProgress);
          result.messagingProviders = providers.length;

          // Capture messaging provider details using category-based tracking
          const typeMap: Record<string, string> = {
            'twilio': 'Twilio (SMS)',
            'vonage': 'Vonage (SMS)',
            'textmagic': 'TextMagic (SMS)',
            'telesign': 'Telesign (SMS)',
            'msg91': 'MSG91 (SMS)',
            'mailgun': 'Mailgun (Email)',
            'sendgrid': 'SendGrid (Email)',
            'smtp': 'SMTP (Email)',
            'apns': 'Apple Push (Push)',
            'fcm': 'Firebase (Push)',
          };
          for (const msgProvider of providers) {
            // Try to decrypt credentials to show non-sensitive info
            let credentialsInfo: Record<string, string | number | boolean | null> = {};
            if (msgProvider.credentials && this.config.crypto?.sourceKey) {
              try {
                let decryptedCreds: string | null = null;
                if (isEncryptedValue(msgProvider.credentials)) {
                  decryptedCreds = decrypt(msgProvider.credentials, this.config.crypto.sourceKey);
                } else {
                  decryptedCreds = msgProvider.credentials;
                }
                if (decryptedCreds) {
                  const creds = JSON.parse(decryptedCreds);
                  // Show non-sensitive credential fields based on provider type
                  if (msgProvider.provider === 'twilio') {
                    credentialsInfo.accountSid = creds.accountSid || null;
                    credentialsInfo.from = creds.from || null;
                  } else if (msgProvider.provider === 'sendgrid') {
                    credentialsInfo.senderEmail = creds.senderEmail || null;
                    credentialsInfo.senderName = creds.senderName || null;
                  } else if (msgProvider.provider === 'mailgun') {
                    credentialsInfo.domain = creds.domain || null;
                    credentialsInfo.senderEmail = creds.senderEmail || null;
                  } else if (msgProvider.provider === 'fcm') {
                    credentialsInfo.projectId = creds.projectId || null;
                  } else if (msgProvider.provider === 'smtp') {
                    credentialsInfo.host = creds.host || null;
                    credentialsInfo.port = creds.port || null;
                    credentialsInfo.username = creds.username || null;
                    credentialsInfo.senderEmail = creds.senderEmail || null;
                  }
                }
              } catch {
                credentialsInfo.credentialsError = 'Failed to parse';
              }
            }

            this.addItem('Messaging Providers', msgProvider._uid, msgProvider.name || msgProvider._uid, 'success', {
              id: msgProvider._uid,
              name: msgProvider.name || null,
              provider: msgProvider.provider,
              type: msgProvider.type,
              typeLabel: typeMap[msgProvider.provider] || msgProvider.provider || 'Unknown',
              enabled: msgProvider.enabled ?? true,
              ...credentialsInfo,
            });
          }
        }
      } catch (error) {
        this.recordError('data', 'messagingProviders', error, true);
      }
    }

    // Transfer project settings (OAuth providers, auth settings, services)
    if (r.oAuthProviders || r.projectSettings) {
      // CRITICAL: Validate OPENSSL keys are configured for encrypted fields (OAuth, SMTP)
      const hasSourceKey = Boolean(this.config.source.opensslKey);
      const hasDestKey = Boolean(this.config.crypto?.destKey);

      if (!hasSourceKey) {
        this.warnings.push('WARNING: No source OPENSSL key configured. OAuth providers and SMTP settings cannot be decrypted and will NOT be transferred.');
      }
      if (!hasDestKey) {
        this.warnings.push('WARNING: No destination OPENSSL key configured. OAuth providers and SMTP settings will appear DISABLED on destination.');
      }

      try {
        this.reportProgress('data', 'projectSettings', 0, 0, 'Reading project settings...');
        const settingsResult = await readProjectSettings(this.sourceDb, srcProjectId, this.config.source.opensslKey, this.onProgress);
        if (settingsResult) {
          const { settings, decryptionStatus } = settingsResult;

          // CRITICAL: Report decryption failures as visible errors
          if (!decryptionStatus.oAuthDecrypted) {
            const errMsg = `OAUTH DECRYPTION FAILED: ${decryptionStatus.oAuthError}. OAuth providers will NOT be transferred.`;
            this.warnings.push(errMsg);
            this.recordError('data', 'oAuthProviders', new Error(errMsg), false, 'decryption');
          }
          if (!decryptionStatus.smtpDecrypted) {
            const errMsg = `SMTP DECRYPTION FAILED: ${decryptionStatus.smtpError}. SMTP settings will NOT be transferred.`;
            this.warnings.push(errMsg);
            this.recordError('data', 'smtp', new Error(errMsg), false, 'decryption');
          }

          // Log OAuth provider status for visibility
          const oAuthCount = Object.keys(settings.oAuthProviders || {}).length;
          const enabledProviders = Object.entries(settings.oAuthProviders || {})
            .filter(([_, config]) => config?.enabled)
            .map(([name]) => name);

          if (oAuthCount > 0) {
            this.reportProgress('data', 'projectSettings', 0, 1,
              `Found ${oAuthCount} OAuth provider(s). Enabled: ${enabledProviders.length > 0 ? enabledProviders.join(', ') : 'none'}`);
          } else if (!decryptionStatus.oAuthDecrypted) {
            this.reportProgress('data', 'projectSettings', 0, 1,
              `OAuth providers ENCRYPTED - decryption failed. Check OPENSSL key.`);
          }

          this.reportProgress('data', 'projectSettings', 0, 1, 'Writing project settings...');
          const writeResult = await writeProjectSettings(this.destDb, destProjectId, settings, this.config.crypto, this.onProgress);

          // Handle writeProjectSettings result
          if (writeResult.success) {
            result.projectSettings = 1;

            // Report action taken
            if (writeResult.action === 'inserted') {
              this.reportProgress('data', 'projectSettings', 1, 1,
                'Project not found in destination - created new project entry with all settings');
            } else if (writeResult.action === 'updated') {
              this.reportProgress('data', 'projectSettings', 1, 1,
                'Updated project settings (all fields including OAuth, SMTP)');
            }

            // Add any warnings from the write operation
            for (const warning of writeResult.warnings) {
              this.warnings.push(warning);
              if (warning.includes('CRITICAL')) {
                this.recordError('data', 'projectSettings', new Error(warning), false, 'encryption');
              }
            }
          } else {
            result.projectSettings = 0;
            for (const warning of writeResult.warnings) {
              this.warnings.push(warning);
              this.recordError('data', 'projectSettings', new Error(warning), false);
            }
          }

          // SMTP status
          const smtp = settings.smtp || {};
          const smtpEnabled = Boolean(smtp.enabled);

          // Enabled services
          const services = settings.services || {};
          const enabledServices = Object.entries(services)
            .filter(([_, enabled]) => enabled)
            .map(([name]) => name);

          // Auth methods from auths field
          const auths = settings.auths || {};
          const authMethods: string[] = [];
          if (auths.emailPassword !== false) authMethods.push('Email/Password');
          if (auths.magicURL) authMethods.push('Magic URL');
          if (auths.emailOTP) authMethods.push('Email OTP');
          if (auths.anonymous) authMethods.push('Anonymous');
          if (auths.invites !== false) authMethods.push('Invites');
          if (auths.jwt) authMethods.push('JWT');
          if (auths.phone) authMethods.push('Phone');

          // Add project settings as a single detailed item with decryption and write status
          const hasDecryptionIssues = !decryptionStatus.oAuthDecrypted || !decryptionStatus.smtpDecrypted;
          const hasWriteIssues = !writeResult.success || writeResult.warnings.length > 0;
          const settingsStatus = (hasDecryptionIssues || !writeResult.success) ? 'failed' : 'success';

          // Collect all warnings for display
          const allWarnings = [
            ...(decryptionStatus.oAuthError ? [`OAuth: ${decryptionStatus.oAuthError}`] : []),
            ...(decryptionStatus.smtpError ? [`SMTP: ${decryptionStatus.smtpError}`] : []),
            ...writeResult.warnings,
          ].filter(w => w.length > 0);

          this.addItem('Project Settings', destProjectId, 'Project Configuration', settingsStatus, {
            writeAction: writeResult.action,
            writeSuccess: writeResult.success,
            // Verification results
            oAuthWritten: writeResult.verification.oAuth.written,
            oAuthEncrypted: writeResult.verification.oAuth.encrypted,
            oAuthVerified: writeResult.verification.oAuth.decryptable,
            oAuthProviderCountWritten: writeResult.verification.oAuth.providerCount ?? 0,
            smtpWritten: writeResult.verification.smtp.written,
            smtpEncrypted: writeResult.verification.smtp.encrypted,
            smtpVerified: writeResult.verification.smtp.decryptable,
            // Source data
            oAuthProviders: enabledProviders.length,
            oAuthProvidersList: enabledProviders.join(', ') || 'None',
            oAuthDecrypted: decryptionStatus.oAuthDecrypted,
            oAuthError: decryptionStatus.oAuthError || null,
            smtpEnabled,
            smtpDecrypted: decryptionStatus.smtpDecrypted,
            smtpError: decryptionStatus.smtpError || null,
            smtpHost: typeof smtp.host === 'string' ? smtp.host : null,
            smtpPort: typeof smtp.port === 'number' ? smtp.port : (typeof smtp.port === 'string' ? smtp.port : null),
            smtpUsername: typeof smtp.username === 'string' ? smtp.username : null,
            smtpSenderEmail: typeof smtp.senderEmail === 'string' ? smtp.senderEmail : null,
            enabledServices: enabledServices.length,
            enabledServicesList: enabledServices.join(', ') || 'None',
            authMethods: authMethods.length,
            authMethodsList: authMethods.join(', ') || 'None',
          },
          // Add all warnings (decryption and write)
          allWarnings.length > 0 ? allWarnings : undefined,
          // Add error message if failed
          (hasDecryptionIssues || !writeResult.success)
            ? (hasDecryptionIssues ? 'Encrypted fields could not be decrypted - check OPENSSL key' : 'Failed to write project settings')
            : undefined
          );

          // Add individual OAuth provider items with appIds (only if decrypted)
          if (decryptionStatus.oAuthDecrypted) {
            for (const [providerName, config] of Object.entries(settings.oAuthProviders || {})) {
              if (config?.enabled) {
                this.addItem('OAuth Providers', providerName, providerName, 'success', {
                  provider: providerName,
                  enabled: true,
                  appId: config.appId || '(not set)',
                  hasSecret: Boolean(config.secret),
                });
              }
            }
          } else {
            // Add a failed OAuth provider item to make the failure visible
            this.addItem('OAuth Providers', 'decryption-failed', 'DECRYPTION FAILED', 'failed', {
              error: decryptionStatus.oAuthError || 'Unknown error',
              hint: 'Check that _APP_OPENSSL_KEY_V1 is correctly configured for source instance',
            }, undefined, decryptionStatus.oAuthError || 'Decryption failed');
          }

          // Also update legacy projectSettings for backwards compatibility
          this.details.projectSettings.oAuthProviders = enabledProviders;
          this.details.projectSettings.smtpEnabled = smtpEnabled;
          this.details.projectSettings.services = enabledServices;
          this.details.projectSettings.authMethods = authMethods;
        }
      } catch (error) {
        this.recordError('data', 'projectSettings', error, true);
      }
    }

    // Transfer ALL _perms tables generically (covers users_perms, sessions_perms, teams_perms, etc.)
    if (this.config.resources.permissions) {
      try {
        this.reportProgress('data', 'permissions', 0, 0, 'Transferring all permissions tables...');
        const permsCount = await this.transferAllPermissionsTables(srcInternalId, destInternalId);
        if (permsCount > 0) {
          this.addItem('Permissions', 'all', `${permsCount} total permissions`, 'success', { count: permsCount });
        }
      } catch (error) {
        this.recordError('data', 'permissions:all', error, true);
      }
    }

    return result;
  }

  /**
   * Transfer all _perms tables except document collection perms (handled during doc transfer)
   */
  private async transferAllPermissionsTables(
    srcInternalId: string,
    destInternalId: string
  ): Promise<number> {
    if (!this.sourceDb || !this.destDb) {
      return 0;
    }

    // List all source tables
    const srcTables = await this.sourceDb.listProjectTables(srcInternalId);

    const permsTables = srcTables.filter(t => {
      if (!t.endsWith('_perms')) return false;
      // Skip collection perms (handled during document transfer)
      if (t.includes('_collection_') && t.includes('_database_')) return false;
      return true;
    });

    let totalTransferred = 0;

    for (const srcPermsTable of permsTables) {
      try {
        // Determine dest table name (replace project internal ID prefix)
        const srcPrefix = `_${srcInternalId}_`;
        const destPrefix = `_${destInternalId}_`;
        const destPermsTable = srcPermsTable.replace(srcPrefix, destPrefix);

        // Read source permissions
        const perms = await readGenericPermissions(this.sourceDb, srcPermsTable);

        if (perms.length === 0) continue;

        // Build appropriate ID mapping based on table type
        const idMap = this.buildIdMapForPermsTable(srcPermsTable);

        // Write permissions (creates table if it doesn't exist)
        await writePermissions(this.destDb, destPermsTable, perms, idMap);

        totalTransferred += perms.length;

        // Extract table name for display (remove prefix)
        const tableSuffix = srcPermsTable.replace(srcPrefix, '').replace('_perms', '');
        this.reportProgress('data', `permissions:${tableSuffix}`, perms.length, perms.length,
          `Transferred ${perms.length} permissions from ${tableSuffix}`);

      } catch (error) {
        this.recordError('data', `permissions:${srcPermsTable}`, error, false);
      }
    }

    return totalTransferred;
  }

  /**
   * Build ID mapping for a specific perms table based on its type
   */
  private buildIdMapForPermsTable(tableName: string): Map<string, string> {
    // Determine resource type from table name and return appropriate mapping
    if (tableName.includes('_users_perms')) return this.idMapping.users;
    if (tableName.includes('_teams_perms')) return this.idMapping.teams;
    if (tableName.includes('_bucket_')) return this.idMapping.files;
    // No mapping needed for sessions/memberships - IDs unchanged
    return new Map();
  }

  /**
   * Phase 3: File transfer via Appwrite API
   *
   * Downloads files from source API and uploads to destination API.
   * After upload, updates timestamps in destination DB to match source.
   */
  private async executePhase3(): Promise<TransferResult['phase3']> {
    const result = { filesTransferred: 0, filesFailed: 0, filesSkipped: 0 };

    if (!this.sourceDb || !this.destDb || !this.schema) {
      return result;
    }

    // Create storage clients
    const sourceStorage = createStorageClient(this.config.source.api);
    const destStorage = createStorageClient(this.config.destination.api);

    // Find project internal IDs
    const srcProjects = await this.sourceDb.listProjects();
    const destProjects = await this.destDb.listProjects();
    const srcProject = srcProjects.find(p => p.id === this.config.source.api.projectId);
    const destProject = destProjects.find(p => p.id === this.config.destination.api.projectId);

    if (!srcProject || !destProject) {
      this.errors.push({
        phase: 'storage',
        resource: 'files',
        error: new Error('Project not found'),
        canRetry: false,
      });
      return result;
    }

    // Transfer files for each bucket
    for (const bucket of this.schema.buckets) {
      try {
        const destBucketId = this.idMapping.buckets.get(bucket.$id);
        if (!destBucketId) continue;

        this.reportProgress('storage', `files:${bucket.name}`, 0, 0, `Transferring files for ${bucket.name}...`);

        // Find bucket internal IDs
        const srcTables = await this.sourceDb.listProjectTables(srcProject.internalId);
        const srcBucketTable = srcTables.find(t => t.includes(`_bucket_`) && t.includes(bucket.$id));
        if (!srcBucketTable) continue;

        const destTables = await this.destDb.listProjectTables(destProject.internalId);
        const destBucketTable = destTables.find(t => t.includes(`_bucket_`) && t.includes(destBucketId));
        if (!destBucketTable) continue;

        const srcBucketInternalId = srcBucketTable.split('_bucket_')[1];
        const destBucketInternalId = destBucketTable.split('_bucket_')[1];

        // Transfer files via API
        const transferResult = await transferBucketFiles(
          sourceStorage,
          destStorage,
          bucket.$id,
          destBucketId,
          this.sourceDb,
          this.destDb,
          srcProject.internalId,
          destProject.internalId,
          srcBucketInternalId,
          destBucketInternalId,
          this.onProgress
        );

        result.filesTransferred += transferResult.transferred;
        result.filesFailed += transferResult.failed;
        result.filesSkipped += transferResult.skipped;

        // Capture file transfer details per bucket
        this.addItem('File Transfers', bucket.$id, bucket.name,
          transferResult.failed > 0 ? 'failed' : 'success', {
            bucket: bucket.name,
            bucketId: bucket.$id,
            transferred: transferResult.transferred,
            failed: transferResult.failed,
            skipped: transferResult.skipped,
            totalFiles: transferResult.transferred + transferResult.failed + transferResult.skipped,
          },
          undefined,
          transferResult.failed > 0 ? `${transferResult.failed} files failed to transfer` : undefined
        );

        // Add errors to main errors list
        for (const err of transferResult.errors) {
          this.recordError('storage', 'files', new Error(err.error), true, err.fileId);
        }
      } catch (error) {
        this.recordError('storage', `files:${bucket.name}`, error, true, bucket.$id);
      }
    }

    return result;
  }

  /**
   * Helper to report progress
   */
  private reportProgress(
    phase: 'schema' | 'data' | 'storage',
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
   * Get resource counts for a project
   */
  static async getResourceCounts(
    config: TransferConfig['source']
  ): Promise<Record<string, number>> {
    const db = await createConnection(config.database);
    try {
      const projects = await db.listProjects();
      const project = projects.find(p => p.id === config.api.projectId);
      if (!project) {
        return {};
      }
      return getProjectResourceCounts(db, project.internalId);
    } finally {
      await db.disconnect();
    }
  }
}

/**
 * Execute a transfer with the given configuration
 */
export async function executeTransfer(
  config: TransferConfig,
  onProgress?: ProgressCallback,
  onError?: ErrorCallback
): Promise<TransferResult> {
  const orchestrator = new TransferOrchestrator(config, onProgress, onError);
  return orchestrator.execute();
}
