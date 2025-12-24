import { EventEmitter } from 'events';
import { ProxyLogEntry } from './types.js';

class ProxyLogger extends EventEmitter {
  private logs: ProxyLogEntry[] = [];
  private maxLogs = 1000;

  log(entry: Omit<ProxyLogEntry, 'timestamp'>): void {
    const logEntry: ProxyLogEntry = {
      timestamp: new Date(),
      ...entry,
    };

    this.logs.push(logEntry);

    // Maintain circular buffer
    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }

    // Emit event for real-time updates
    this.emit('log', logEntry);
  }

  getLogs(): ProxyLogEntry[] {
    return [...this.logs];
  }

  getRecentLogs(count: number = 100): ProxyLogEntry[] {
    return this.logs.slice(-count);
  }

  clear(): void {
    this.logs = [];
    this.emit('clear');
  }

  getStats(): { total: number; errors: number; avgDuration: number } {
    const total = this.logs.length;
    const errors = this.logs.filter(log => log.status >= 400).length;
    const avgDuration = total > 0
      ? this.logs.reduce((sum, log) => sum + log.duration, 0) / total
      : 0;

    return { total, errors, avgDuration };
  }
}

export const proxyLogger = new ProxyLogger();
