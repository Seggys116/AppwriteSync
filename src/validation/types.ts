/**
 * Validation Types
 *
 * Types for comparing two Appwrite projects to verify their data matches.
 */

import type { InstanceConfig } from '../transfer/types.js';

/**
 * Resource selection for validation
 * Comprehensive coverage of all transferable resources
 */
export interface ValidationResourceSelection {
  // Authentication & User Management
  users: boolean;
  sessions: boolean;
  authenticators: boolean;    // TOTP/MFA data
  identities: boolean;        // OAuth identities per user
  tokens: boolean;           // Auth/reset tokens
  targets: boolean;          // Messaging targets
  challenges: boolean;       // MFA challenges

  // Teams
  teams: boolean;
  memberships: boolean;

  // Content
  documents: boolean;
  fileMetadata: boolean;

  // Project Configuration
  projectSettings: boolean;   // OAuth, SMTP, auth settings, services
  platforms: boolean;        // iOS/Android/Web configs
  keys: boolean;             // API keys
  devKeys: boolean;          // Dev API keys
  webhooks: boolean;         // Project webhooks
  rules: boolean;            // Domain routing rules

  // Compute Resources
  functions: boolean;        // Function definitions
  sites: boolean;            // Site definitions
  variables: boolean;        // Environment variables
  schedules: boolean;        // Cron schedules
  stats: boolean;            // Usage statistics

  // VCS Integration
  installations: boolean;    // VCS provider connections
  repositories: boolean;     // Git repositories

  // Messaging
  messagingProviders: boolean; // SMS/Email/Push providers

  // Integrity Checks
  crossReferences: boolean;  // Validate foreign key relationships
  encryptionCheck: boolean;  // Validate encrypted fields are properly formatted

  // Comparison Options
  validatePermissions?: boolean;  // Whether to compare _permissions fields (default: false)
}

/**
 * Validation configuration
 */
export interface ValidationConfig {
  source: InstanceConfig;
  destination: InstanceConfig;
  projectId: string;
  resources: ValidationResourceSelection;
}

/**
 * Nested diff for object/array fields
 */
export interface NestedDiff {
  type: 'added' | 'removed' | 'changed' | 'type_changed';
  path: string;
  sourceValue?: unknown;
  destValue?: unknown;
}

/**
 * Field-level difference
 */
export interface FieldDiff {
  field: string;
  sourceValue: unknown;
  destValue: unknown;
  nestedDiffs?: NestedDiff[];  // For object/array fields, shows specific changes
}

/**
 * Record-level difference
 */
export interface RecordDiff {
  id: string;
  status: 'source_only' | 'dest_only' | 'different';
  resourceType: string;
  fields?: FieldDiff[];
  sourceRecord?: Record<string, unknown>;
  destRecord?: Record<string, unknown>;
}

/**
 * Validation result for a single resource type
 */
export interface ResourceValidationResult {
  resourceType: string;
  sourceCount: number;
  destCount: number;
  matchingCount: number;
  sourceOnlyCount: number;
  destOnlyCount: number;
  differentCount: number;
  differences: RecordDiff[];
}

/**
 * Validation summary
 */
export interface ValidationSummary {
  totalSourceRecords: number;
  totalDestRecords: number;
  totalMatching: number;
  totalDifferent: number;
  totalSourceOnly: number;
  totalDestOnly: number;
}

/**
 * Integrity check issue
 */
export interface IntegrityIssue {
  type: 'orphan' | 'missing_reference' | 'inconsistent' | 'encryption_mismatch';
  severity: 'error' | 'warning';
  resource: string;
  recordId: string;
  message: string;
  details?: Record<string, unknown>;
}

/**
 * Integrity check result
 */
export interface IntegrityCheckResult {
  checkType: string;
  passed: boolean;
  issues: IntegrityIssue[];
}

/**
 * Overall validation result
 */
export interface ValidationResult {
  success: boolean;
  resources: ResourceValidationResult[];
  summary: ValidationSummary;
  integrityChecks: IntegrityCheckResult[];
  duration: number;
}

/**
 * Validation phase
 */
export type ValidationPhase = 'connecting' | 'reading' | 'comparing' | 'complete';

/**
 * Validation progress
 */
export interface ValidationProgress {
  phase: ValidationPhase;
  resource: string;
  current: number;
  total: number;
  message: string;
}

export type ValidationProgressCallback = (progress: ValidationProgress) => void;
