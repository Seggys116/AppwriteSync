import { ProxyServer } from './server.js';
import { proxyLogger } from './logger.js';
import { ProxyConfig, ProxyStatus, ProxyLogEntry } from './types.js';

class ProxyManager {
  private static instance: ProxyManager;
  private server: ProxyServer | null = null;
  private config: ProxyConfig | null = null;

  private constructor() {}

  static getInstance(): ProxyManager {
    if (!ProxyManager.instance) {
      ProxyManager.instance = new ProxyManager();
    }
    return ProxyManager.instance;
  }

  async startProxy(config: ProxyConfig): Promise<void> {
    if (this.server) {
      throw new Error('Proxy is already running. Stop it first before starting a new one.');
    }

    this.config = config;
    this.server = new ProxyServer(config);
    proxyLogger.clear();

    await this.server.start();
  }

  async stopProxy(): Promise<void> {
    if (!this.server) {
      throw new Error('No proxy is currently running.');
    }

    await this.server.stop();
    this.server = null;
    this.config = null;
  }

  getStatus(): ProxyStatus {
    if (!this.server || !this.config) {
      return {
        running: false,
        requestCount: 0,
        errorCount: 0,
      };
    }

    const stats = this.server.getStats();
    const logStats = proxyLogger.getStats();

    return {
      running: this.server.isRunning(),
      port: this.config.proxyPort,
      uptime: stats.uptime,
      requestCount: stats.requestCount,
      errorCount: stats.errorCount,
      targetProfile: this.config.targetProfile,
    };
  }

  getLogs(count: number = 100): ProxyLogEntry[] {
    return proxyLogger.getRecentLogs(count);
  }

  isRunning(): boolean {
    return this.server !== null && this.server.isRunning();
  }

  getConfig(): ProxyConfig | null {
    return this.config;
  }
}

export const proxyManager = ProxyManager.getInstance();
