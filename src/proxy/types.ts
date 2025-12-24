import { FieldTransformation, DocumentPatchRule, ResourceFilterRule, VersionCompatibilityConfig } from './transformers/types.js';

export interface ProxyConfig {
  id: string;
  name: string;
  targetProfile: string; // Profile name to proxy
  proxyPort: number;
  enabled: boolean;
  transformations: TransformationRules;
}

export interface TransformationRules {
  fieldTransformations: FieldTransformation[];
  documentPatching: DocumentPatchRule[];
  resourceFiltering: ResourceFilterRule[];
  versionCompatibility: VersionCompatibilityConfig;
}

export interface ProxyStatus {
  running: boolean;
  port?: number;
  uptime?: number;
  requestCount: number;
  errorCount: number;
  targetProfile?: string;
}

export interface ProxyLogEntry {
  timestamp: Date;
  method: string;
  path: string;
  status: number;
  duration: number;
  transformationCount: number;
  error?: string;
  requestBody?: any;
  responseBody?: any;
}
