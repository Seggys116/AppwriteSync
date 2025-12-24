// Field Transformation Types
export type FieldTransformationType = 'email' | 'phone' | 'datetime' | 'url';
export type FieldTransformationAction = 'anonymize' | 'prefix' | 'format' | 'map' | 'convert';

export interface FieldTransformation {
  type: FieldTransformationType;
  action: FieldTransformationAction;
  config: Record<string, any>;
  applyTo?: string[]; // Specific field names, if undefined applies to all fields of that type
}

export interface EmailTransformationConfig {
  domain?: string; // For anonymization
  prefix?: string; // For prefixing
}

export interface PhoneTransformationConfig {
  defaultCountry?: string; // Default country code for E.164 formatting
}

export interface DatetimeTransformationConfig {
  targetTimezone?: string; // Target timezone (defaults to UTC)
}

export interface UrlTransformationConfig {
  mappings: Record<string, string>; // Domain mapping: old.com -> new.com
}

// Document Patching Types
export type DocumentPatchType = 'rename_field' | 'add_metadata' | 'business_rule' | 'cleanup_nulls';

export interface DocumentPatchRule {
  type: DocumentPatchType;
  config: Record<string, any>;
  applyToCollections?: string[]; // Specific collections, if undefined applies to all
}

export interface RenameFieldConfig {
  mappings: Record<string, string>; // oldFieldName -> newFieldName
}

export interface AddMetadataConfig {
  sourceId?: boolean; // Add _sourceId field
  timestamp?: boolean; // Add _migratedAt field
  customFields?: Record<string, any>; // Custom metadata fields
}

export interface CleanupNullsConfig {
  recursive?: boolean; // Clean nested objects
}

export interface BusinessRuleConfig {
  // Custom transformation function as string (eval'd)
  rule: string;
}

// Resource Filtering Types
export type ResourceFilterType = 'skip_collection' | 'skip_document' | 'skip_field';
export type FilterOperator = 'equals' | 'contains' | 'matches' | 'not_equals' | 'in';

export interface ResourceFilterRule {
  type: ResourceFilterType;
  condition: FilterCondition;
}

export interface FilterCondition {
  field?: string; // Field name to check
  operator: FilterOperator;
  value: any; // Value to compare against
}

// Version Compatibility Types
export interface VersionCompatibilityConfig {
  sourceVersion: 'old' | 'new'; // Source server version
  targetVersion: 'old' | 'new'; // Target server version
  autoConvert: boolean; // Automatically convert between versions
}

export interface AttributeTypeMapping {
  [key: string]: string; // Source type -> Target type
}
