import * as crypto from 'crypto';
import {
  FieldTransformation,
  EmailTransformationConfig,
  PhoneTransformationConfig,
  DatetimeTransformationConfig,
  UrlTransformationConfig,
} from './types.js';

export function transformEmail(email: string, config: EmailTransformationConfig, action: string): string {
  if (action === 'anonymize') {
    const hash = crypto.createHash('sha256').update(email).digest('hex').substring(0, 16);
    return `${hash}@${config.domain || 'anonymized.local'}`;
  } else if (action === 'prefix') {
    const [local, domain] = email.split('@');
    if (!domain) return email;
    return `${config.prefix || 'migrated'}+${local}@${domain}`;
  }
  return email;
}

export function transformPhone(phone: string, config: PhoneTransformationConfig): string {
  const cleaned = phone.replace(/[^0-9+]/g, '');
  if (!cleaned.startsWith('+')) {
    return `+${config.defaultCountry || '1'}${cleaned}`;
  }
  return cleaned;
}

export function transformDatetime(datetime: string, config: DatetimeTransformationConfig): string {
  try {
    const dt = new Date(datetime);
    if (isNaN(dt.getTime())) return datetime;
    return dt.toISOString();
  } catch {
    return datetime;
  }
}

export function transformUrl(url: string, config: UrlTransformationConfig): string {
  try {
    const urlObj = new URL(url);
    const newDomain = config.mappings[urlObj.hostname];
    if (newDomain) {
      urlObj.hostname = newDomain;
    }
    return urlObj.toString();
  } catch {
    return url;
  }
}

export function applyFieldTransformations(
  document: any,
  rules: FieldTransformation[]
): any {
  if (!document || typeof document !== 'object') {
    return document;
  }

  const result = { ...document };

  for (const rule of rules) {
    const fieldsToTransform = rule.applyTo || Object.keys(result);

    for (const fieldName of fieldsToTransform) {
      if (!(fieldName in result)) continue;

      const value = result[fieldName];
      if (value === null || value === undefined) continue;

      try {
        switch (rule.type) {
          case 'email':
            if (typeof value === 'string' && value.includes('@')) {
              result[fieldName] = transformEmail(
                value,
                rule.config as EmailTransformationConfig,
                rule.action
              );
            }
            break;

          case 'phone':
            if (typeof value === 'string') {
              result[fieldName] = transformPhone(
                value,
                rule.config as PhoneTransformationConfig
              );
            }
            break;

          case 'datetime':
            if (typeof value === 'string') {
              result[fieldName] = transformDatetime(
                value,
                rule.config as DatetimeTransformationConfig
              );
            }
            break;

          case 'url':
            if (typeof value === 'string' && (value.startsWith('http://') || value.startsWith('https://'))) {
              result[fieldName] = transformUrl(
                value,
                rule.config as UrlTransformationConfig
              );
            }
            break;
        }
      } catch (error) {
        console.error(`Error transforming field ${fieldName}:`, error);
      }
    }
  }

  return result;
}
