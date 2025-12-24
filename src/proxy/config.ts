import { loadConfig, saveConfig as saveMainConfig } from '../config/config.js';
import { ProxyConfig } from './types.js';

export function listProxyConfigs(): ProxyConfig[] {
  const config = loadConfig();
  return config.proxyConfigs || [];
}

export function getProxyConfig(id: string): ProxyConfig | undefined {
  const configs = listProxyConfigs();
  return configs.find(c => c.id === id);
}

export function saveProxyConfig(proxyConfig: ProxyConfig): void {
  const config = loadConfig();
  if (!config.proxyConfigs) {
    config.proxyConfigs = [];
  }

  const existingIndex = config.proxyConfigs.findIndex(c => c.id === proxyConfig.id);
  if (existingIndex >= 0) {
    config.proxyConfigs[existingIndex] = proxyConfig;
  } else {
    config.proxyConfigs.push(proxyConfig);
  }

  saveMainConfig(config);
}

export function deleteProxyConfig(id: string): void {
  const config = loadConfig();
  if (config.proxyConfigs) {
    config.proxyConfigs = config.proxyConfigs.filter(c => c.id !== id);
    saveMainConfig(config);
  }
}

export function createDefaultProxyConfig(name: string, targetProfile: string, port: number = 8080): ProxyConfig {
  return {
    id: `proxy-${Date.now()}`,
    name,
    targetProfile,
    proxyPort: port,
    enabled: true,
    transformations: {
      fieldTransformations: [],
      documentPatching: [],
      resourceFiltering: [],
      versionCompatibility: {
        sourceVersion: 'new',
        targetVersion: 'old',
        autoConvert: true,
      },
    },
  };
}
