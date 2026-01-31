/**
 * Transfer module types for hybrid API + DB migration
 *
 * SIMPLIFIED: Storage is now handled via Appwrite API (no direct storage access needed)
 */

// Appwrite version identifiers
export type AppwriteVersion = '1.7.4' | '1.8.1';

/**
 * API connection configuration (for schema and file operations)
 */
export interface ApiConfig {
  endpoint: string;      // https://appwrite.example.com/v1
  projectId: string;     // Project ID or 'console' for admin
  apiKey: string;        // API key with all required scopes
  selfSigned?: boolean;  // Allow self-signed certificates (disable TLS verify)
}

/**
 * MariaDB connection configuration (for data operations)
 */
export interface DatabaseConfig {
  host: string;
  port: number;          // Default 3306
  user: string;
  password: string;
  database: string;      // Usually 'appwrite'
}

/**
 * Complete instance configuration (simplified - no storage config needed)
 */
export interface InstanceConfig {
  name: string;
  api: ApiConfig;
  database: DatabaseConfig;
  appwriteVersion: AppwriteVersion;
  opensslKey?: string;  // _APP_OPENSSL_KEY_V1 for encryption/decryption
}

/**
 * Resource selection for transfer
 *
 * Comprehensive data migration including:
 * - Schema (via API)
 * - User data (via DB with preserved fields)
 * - Functions/Sites (definitions with env vars)
 * - Project configuration (OAuth, settings, platforms, keys)
 * - Messaging (topics, subscribers, providers)
 * - Files (via API with timestamp fix)
 */
export interface ResourceSelection {
  // Via API (structure)
  databases: boolean;
  collections: boolean;
  attributes: boolean;
  indexes: boolean;
  buckets: boolean;

  // Via DB (user data with preserved fields)
  users: boolean;
  sessions: boolean;
  identities: boolean;   // OAuth provider identities
  tokens: boolean;       // Auth/reset tokens
  authenticators: boolean; // TOTP/MFA authenticators
  targets: boolean;      // Messaging targets
  challenges: boolean;   // MFA challenges
  teams: boolean;
  memberships: boolean;
  documents: boolean;
  fileMetadata: boolean;

  // Messaging
  messages: boolean;     // Topics, subscribers, messages

  // Functions/Sites (via DB - definitions with env vars)
  functions: boolean;    // Function definitions with vars
  sites: boolean;        // Site definitions with vars
  variables: boolean;    // Environment variables

  // Stats (via DB - usage statistics)
  stats: boolean;        // Usage statistics per project

  // Project Configuration (via DB)
  oAuthProviders: boolean;   // OAuth provider configs (from _console_projects)
  projectSettings: boolean;  // Auth settings, services (from _console_projects)
  platforms: boolean;        // iOS/Android/Web platform configs
  keys: boolean;            // API keys with scopes
  devKeys: boolean;         // Dev API keys
  webhooks: boolean;        // Project webhooks
  rules: boolean;           // Domain routing rules

  // VCS (via DB)
  installations: boolean;   // VCS provider connections
  repositories: boolean;    // Connected Git repositories

  // Messaging Providers (via DB)
  messagingProviders: boolean; // SMS/Email/Push provider configs

  // Schedules (via DB - cron schedules for functions/messages)
  schedules: boolean;

  // Files via API (download from source, upload to dest, fix timestamps in DB)
  files: boolean;

  // Permissions (via DB - _perms tables for users, sessions, teams, buckets, etc.)
  permissions: boolean;
}

/**
 * Conflict resolution strategy
 */
export type ConflictResolution = 'skip' | 'overwrite' | 'ask';

/**
 * Crypto configuration for re-encrypting data
 */
export interface CryptoConfig {
  enabled: boolean;
  sourceKey: string;      // APP_OPENSSL_KEY_V1 from source
  destKey: string;        // APP_OPENSSL_KEY_V1 from destination
  destVersion?: string;   // Key version for destination (default "1")
}

/**
 * Transfer configuration
 */
export interface TransferConfig {
  source: InstanceConfig;
  destination: InstanceConfig;
  projectId: string;
  resources: ResourceSelection;
  conflictResolution: ConflictResolution;
  preserveIds: boolean;
  preserveTimestamps: boolean;
  crypto?: CryptoConfig;  // Optional crypto re-encoding config
  attributeModifications?: import('./attributeModifications.js').AttributeModificationMap;  // Schema modifications from editor
}

/**
 * ID mapping between source and destination
 */
export interface IdMapping {
  databases: Map<string, string>;      // srcInternalId -> destInternalId
  collections: Map<string, string>;
  users: Map<string, string>;
  teams: Map<string, string>;
  buckets: Map<string, string>;
  files: Map<string, string>;
  topics: Map<string, string>;         // Messaging topics
  functions: Map<string, string>;      // Function internal IDs
  sites: Map<string, string>;          // Site internal IDs
  installations: Map<string, string>;  // VCS installation internal IDs
  repositories: Map<string, string>;   // Git repository internal IDs
  providers: Map<string, string>;      // Messaging provider internal IDs
}

/**
 * Transfer phase
 */
export type TransferPhase = 'schema' | 'data' | 'storage';

/**
 * Transfer progress callback
 */
export interface TransferProgress {
  phase: TransferPhase;
  resource: string;
  current: number;
  total: number;
  message: string;
}

export type ProgressCallback = (progress: TransferProgress) => void;

/**
 * Transfer error
 */
export interface TransferError {
  phase: TransferPhase;
  resource: string;
  resourceId?: string;
  error: Error;
  canRetry: boolean;
}

export type ErrorCallback = (error: TransferError) => Promise<'retry' | 'skip' | 'abort'>;

/**
 * Individual resource transfer detail for results display
 * Tracks per-item status, metadata, and any issues
 */
export interface ResourceTransferDetail {
  id: string;                                 // Resource ID (e.g., user ID, collection ID)
  name: string;                               // Display name
  status: 'success' | 'skipped' | 'failed';  // Transfer status
  details: Record<string, string | number | boolean | null>;  // Key metadata fields
  warnings?: string[];                        // Any warnings during transfer
  error?: string;                             // Error message if failed
}

/**
 * Category of transferred resources with per-item details
 */
export interface TransferCategoryDetail {
  name: string;                               // Category name (e.g., "Users", "Collections")
  phase: TransferPhase;                       // Which phase (schema, data, storage)
  description: string;                        // Human-readable description
  total: number;                              // Total items in category
  successful: number;                         // Successfully transferred
  skipped: number;                            // Skipped items
  failed: number;                             // Failed items
  items: ResourceTransferDetail[];            // Individual item details
}

/**
 * User data from database (with sensitive fields)
 *
 * Note: TOTP data is stored in the separate 'authenticators' collection,
 * not in the users table. The 'authenticators' field is a SubQuery relationship.
 */
export interface UserData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  _permissions: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  status: boolean;
  labels: string[];
  password: string | null;        // Encrypted hash
  hash: string;                   // Algorithm (argon2, bcrypt, etc.)
  hashOptions: Record<string, unknown>;  // Salt, cost, etc.
  passwordUpdate: Date | null;
  passwordHistory: string[];
  registration: Date;
  emailVerification: boolean;
  phoneVerification: boolean;
  mfa: boolean;
  mfaRecoveryCodes: string[];     // Encrypted backup codes
  prefs: Record<string, unknown>;
  accessedAt: Date | null;
  search: string | null;

  // 1.8.1-only fields (not present in 1.7.4)
  emailCanonical?: string | null;
  emailIsFree?: boolean;
  emailIsDisposable?: boolean;
  emailIsCorporate?: boolean;
  emailIsCanonical?: boolean;
}

/**
 * Authenticator data (TOTP/MFA) from database
 *
 * This is stored in a separate collection from users.
 * The 'data' field contains the TOTP secret and is JSON+encrypted.
 */
export interface AuthenticatorData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  _permissions: string;
  userInternalId: string;
  userId: string;
  type: string;                   // e.g., "totp"
  verified: boolean;
  data: string;                   // JSON+encrypted (contains TOTP secret)
}

/**
 * Session data from database (with secrets)
 */
export interface SessionData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  userInternalId: string;
  userId: string;
  provider: string;
  providerUid: string;
  providerAccessToken: string | null;      // Encrypted
  providerAccessTokenExpiry: Date | null;
  providerRefreshToken: string | null;     // Encrypted
  secret: string;                          // Session secret
  expire: Date;
  factors: string[];
  countryCode: string;
}

/**
 * Document data from database
 */
export interface DocumentData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  _permissions: string;
  [key: string]: unknown;
}

/**
 * Permission entry
 */
export interface PermissionData {
  _id: number;
  _type: string;
  _permission: string;
  _document: string;
}

/**
 * File metadata from database
 */
export interface FileMetadata {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  bucketId: string;
  bucketInternalId: string;
  name: string;
  signature: string;
  mimeType: string;
  sizeOriginal: number;
  chunksTotal: number;
  chunksUploaded: number;
  search: string;
  metadata: Record<string, unknown>;
}

/**
 * File transfer result (API-based)
 */
export interface FileTransferResult {
  fileId: string;
  bucketId: string;
  success: boolean;
  error?: string;
  sourceTimestamps?: {
    createdAt: Date;
    updatedAt: Date;
  };
}

/**
 * Messaging topic data
 */
export interface TopicData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  name: string;
  description: string;
  subscribe: string[];
}

/**
 * Messaging subscriber data
 */
export interface SubscriberData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  topicId: string;
  topicInternalId: string;
  userId: string;
  userInternalId: string;
  targetId: string;
  targetInternalId: string;
}

/**
 * Message data
 */
export interface MessageData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  providerId: string;
  providerInternalId: string;
  providerType: string;
  scheduledAt: Date | null;
  deliveredAt: Date | null;
  deliveryErrors: string[];
  topics: string[];
  users: string[];
  targets: string[];
  data: Record<string, unknown>;
  status: string;
  search: string;
}

/**
 * Function data from database
 */
export interface FunctionData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  _permissions: string;
  name: string;
  enabled: boolean;
  live: boolean;
  logging: boolean;
  runtime: string;
  execute: string[];
  events: string[];
  schedule: string | null;
  scheduleId: string | null;
  scheduleInternalId: string | null;
  timeout: number | null;
  entrypoint: string | null;
  commands: string | null;
  version: string;
  specification: string | null;
  scopes: string[];
  // Active deployment
  deploymentId: string | null;
  deploymentInternalId: string | null;
  deploymentCreatedAt: Date | null;
  // Latest deployment
  latestDeploymentId: string | null;
  latestDeploymentInternalId: string | null;
  latestDeploymentCreatedAt: Date | null;
  latestDeploymentStatus: string | null;
  // VCS integration
  installationId: string | null;
  installationInternalId: string | null;
  repositoryId: string | null;
  repositoryInternalId: string | null;
  providerRepositoryId: string | null;
  providerBranch: string | null;
  providerRootDirectory: string | null;
  providerSilentMode: boolean;
  search: string | null;
}

/**
 * Site data from database
 */
export interface SiteData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  _permissions: string;
  name: string;
  enabled: boolean;
  live: boolean;
  logging: boolean;
  framework: string | null;
  buildRuntime: string;
  adapter: string | null;
  fallbackFile: string | null;
  outputDirectory: string | null;
  buildCommand: string | null;
  installCommand: string | null;
  timeout: number | null;
  specification: string | null;
  // Active deployment
  deploymentId: string | null;
  deploymentInternalId: string | null;
  deploymentCreatedAt: Date | null;
  deploymentScreenshotLight: string | null;
  deploymentScreenshotDark: string | null;
  // Latest deployment
  latestDeploymentId: string | null;
  latestDeploymentInternalId: string | null;
  latestDeploymentCreatedAt: Date | null;
  latestDeploymentStatus: string | null;
  // VCS integration
  installationId: string | null;
  installationInternalId: string | null;
  repositoryId: string | null;
  repositoryInternalId: string | null;
  providerRepositoryId: string | null;
  providerBranch: string | null;
  providerRootDirectory: string | null;
  providerSilentMode: boolean;
  search: string | null;
}

/**
 * Environment variable data from database
 * Note: value field is encrypted
 */
export interface VariableData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  resourceType: string;      // 'function', 'site', 'project'
  resourceId: string | null;
  resourceInternalId: string | null;
  key: string;
  value: string;            // Encrypted
  secret: boolean;
  search: string | null;
}

/**
 * Platform data from database (iOS/Android/Web configs)
 */
export interface PlatformData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  projectId: string | null;
  projectInternalId: string;
  type: string;              // 'web', 'flutter-ios', 'flutter-android', etc.
  name: string;
  key: string | null;        // Bundle ID or package name
  store: string | null;      // App store URL
  hostname: string | null;   // For web platforms
}

/**
 * API Key data from database
 * Note: secret field is encrypted
 */
export interface KeyData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  projectId: string | null;
  projectInternalId: string;
  name: string;
  scopes: string[];
  secret: string;            // Encrypted
  expire: Date | null;
  accessedAt: Date | null;
  sdks: string[];
}

/**
 * Dev API Key data from database
 * Note: secret field is encrypted
 */
export interface DevKeyData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  projectId: string;
  projectInternalId: string;
  name: string;
  secret: string;            // Encrypted
  expire: Date | null;
  accessedAt: Date | null;
  sdks: string[];
}

/**
 * Webhook data from database
 * Note: httpPass and signatureKey fields may be encrypted
 */
export interface WebhookData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  projectId: string | null;
  projectInternalId: string;
  name: string;
  url: string;
  httpUser: string | null;
  httpPass: string | null;   // Encrypted
  security: boolean;
  events: string[];
  signatureKey: string | null;
  enabled: boolean;
  logs: string;
  attempts: number;
}

/**
 * Domain rule data from database
 */
export interface RuleData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  projectId: string;
  projectInternalId: string;
  domain: string;
  type: string | null;       // 'api', 'redirect', 'deployment'
  trigger: string | null;    // 'manual', 'deployment', ''
  redirectUrl: string | null;
  redirectStatusCode: number | null;
  deploymentResourceType: string | null;
  deploymentId: string | null;
  deploymentInternalId: string | null;
  deploymentResourceId: string | null;
  deploymentResourceInternalId: string | null;
  deploymentVcsProviderBranch: string | null;
  status: string | null;
  certificateId: string | null;
  search: string | null;
  owner: string | null;
  region: string;
}

/**
 * VCS Installation data from database
 */
export interface InstallationData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  projectId: string;
  projectInternalId: string;
  provider: string;          // 'github', 'gitlab', etc.
  organization: string;
  personal: boolean;
  providerInstallationId: string;
  personalAccessToken?: string;   // Encrypted
  personalRefreshToken?: string;  // Encrypted
}

/**
 * Git Repository data from database (1.8.1 schema)
 */
export interface RepositoryData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  installationId: string;
  installationInternalId: string;
  projectId: string;
  projectInternalId: string;
  providerRepositoryId: string;
  resourceId: string;
  resourceInternalId: string | null;
  resourceType: string;
  providerPullRequestIds: string[];
}

/**
 * Messaging Provider data from database
 * Note: credentials field is encrypted JSON
 */
export interface MessagingProviderData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  _permissions: string;
  name: string;
  provider: string;          // 'twilio', 'sendgrid', 'fcm', etc.
  type: string;              // 'sms', 'email', 'push'
  enabled: boolean;
  credentials: string;       // Encrypted JSON
  options: Record<string, unknown>;
  search: string;
}

/**
 * Project settings data from _console_projects table
 * Contains OAuth provider configs and auth settings
 */
export interface ProjectSettingsData {
  _id: number;
  _uid: string;              // Project ID
  _createdAt: Date;
  _updatedAt: Date;
  name: string;
  teamId: string | null;
  teamInternalId: string;
  region: string | null;
  description: string | null;
  logo: string | null;
  url: string | null;
  version: string | null;
  // Legal info
  legalName: string | null;
  legalCountry: string | null;
  legalState: string | null;
  legalCity: string | null;
  legalAddress: string | null;
  legalTaxId: string | null;
  // Settings (JSON fields)
  services: Record<string, boolean>;     // Enabled services
  apis: Record<string, boolean>;         // API access settings
  auths: Record<string, unknown>;        // Auth limits and settings
  oAuthProviders: Record<string, {       // OAuth provider configs (encrypted)
    enabled: boolean;
    appId: string;
    secret: string;
  }>;
  smtp: Record<string, unknown>;         // SMTP settings (encrypted)
  templates: Record<string, unknown>;    // Email templates
  // Other
  database: string;
  accessedAt: Date | null;
  search: string | null;
}

/**
 * Identity data from database (OAuth identities)
 */
export interface IdentityData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  userInternalId: string;
  userId: string;
  provider: string;
  providerUid: string;
  providerEmail: string | null;
  providerAccessToken: string | null;      // Encrypted
  providerAccessTokenExpiry: Date | null;
  providerRefreshToken: string | null;     // Encrypted
}

/**
 * Token data from database (auth/reset tokens)
 */
export interface TokenData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  userInternalId: string;
  userId: string;
  type: number;
  secret: string;            // Encrypted
  expire: Date;
  phrase: string | null;
}

/**
 * Target data from database (messaging targets)
 */
export interface TargetData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  userInternalId: string;
  userId: string;
  providerInternalId: string | null;
  providerId: string | null;
  providerType: string;
  identifier: string;
  name: string | null;
  expired: boolean;
}

/**
 * Challenge data from database (MFA challenges)
 */
export interface ChallengeData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  userInternalId: string;
  userId: string;
  type: string;
  token: string;             // Encrypted
  expire: Date;
}

/**
 * Stats data from database (usage statistics)
 * Stored in _${projectInternalId}_stats table
 */
export interface StatsData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  metric: string;            // e.g., "users", "storage.files.count"
  region: string;            // Deployment region
  value: number;             // Metric value
  time: Date;                // Timestamp
  period: string;            // "1d", "30m", etc.
}

/**
 * Schedule data from database (cron schedules)
 * Stored in _console_schedules table
 * Used for scheduled function executions and message sending
 */
export interface ScheduleData {
  _id: number;
  _uid: string;
  _createdAt: Date;
  _updatedAt: Date;
  resourceType: string;      // 'function' or 'message'
  resourceInternalId: string | null;
  resourceId: string | null;
  resourceUpdatedAt: Date | null;
  projectId: string;
  schedule: string | null;   // Cron expression
  data: string | null;       // Encrypted JSON with execution context
  active: boolean | null;
  region: string;
}
