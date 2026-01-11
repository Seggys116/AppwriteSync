/**
 * Transfer Module
 *
 * Hybrid API + Direct DB transfer system for Appwrite projects.
 *
 * SIMPLIFIED: Storage is now handled via Appwrite API (no direct storage access)
 */

// Types
export * from './types.js';

// Database layer
export { DatabaseConnection, createConnection } from './db/connection.js';
export {
  readUsers,
  readSessions,
  readTeams,
  readMemberships,
  readDocuments,
  readFiles,
  readDocumentPermissions,
  readDatabases,
  readBuckets,
  getProjectResourceCounts,
} from './db/reader.js';
export {
  writeUsers,
  writeSessions,
  writeTeams,
  writeMemberships,
  writeDocuments,
  writeFileMetadata,
  writePermissions,
  batchInsert,
} from './db/writer.js';
export {
  transformDocument,
  transformUser,
  transformSession,
  transformAttribute,
  transformPermissions,
  validateDocumentBatch,
  isTransformSupported,
  getTransformWarnings,
  isAttributeTypeSupported,
  getUnsupportedAttributeTypes,
  estimateTransformSizeChange,
} from './db/transformers.js';

// API layer
export {
  discoverSchema,
  getSchemaSummary,
  type DiscoveredSchema,
  type DiscoveredDatabase,
  type DiscoveredCollection,
  type DiscoveredAttribute,
  type DiscoveredIndex,
  type DiscoveredBucket,
  type DiscoveredFunction,
  type DiscoveredDeployment,
} from './api/discovery.js';
export { createSchema, createRelationshipAttributes } from './api/schema.js';

// File transfer via API
export {
  createStorageClient,
  transferFileViaApi,
  updateFileTimestamps,
  transferBucketFiles,
  getFileMetadataFromDb,
  listBucketFilesFromDb,
} from './api/files.js';

// Messaging transfer
export {
  readTopics,
  readSubscribers,
  readMessages,
  writeTopics,
  writeSubscribers,
  writeMessages,
  transferMessaging,
} from './api/messaging.js';

// Orchestrator
export {
  TransferOrchestrator,
  executeTransfer,
  type TransferResult,
} from './orchestrator.js';

// Attribute modifications
export {
  makeModificationKey,
  parseModificationKey,
  isModified,
  getEncryptionChange,
  getTypeChange,
  getModificationSummary,
  filterActualModifications,
  getAllEncryptionChanges,
  getAllTypeChanges,
  validateModification,
  type AttributeModification,
  type AttributeModificationMap,
  type SchemaEditorResult,
  type AttributeProperties,
  type ModifiableAttributeType,
  type EncryptionChange,
  type TypeChange,
} from './attributeModifications.js';

// Type transformers
export {
  transformValue,
  handleEncryptionChange,
  transformDocumentValue,
  getEncryptedAttributeKeys,
  isTypeConversionSupported,
  getTypeConversionWarnings,
} from './db/typeTransformers.js';
