import express, { Express, Request, Response } from 'express';
import { Server } from 'http';
import { forwardRequest } from './forwarder.js';
import { proxyLogger } from './logger.js';
import { interceptResponse } from './interceptor.js';
import { ProxyConfig } from './types.js';
import { getProfile } from '../config/config.js';

export class ProxyServer {
  private app: Express;
  private server: Server | null = null;
  private config: ProxyConfig;
  private requestCount = 0;
  private errorCount = 0;
  private startTime: Date | null = null;

  constructor(config: ProxyConfig) {
    this.config = config;
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
  }

  private setupMiddleware(): void {
    this.app.use(express.json({ limit: '50mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '50mb' }));
  }

  private setupRoutes(): void {
    // Health check endpoint
    this.app.get('/proxy/health', (req: Request, res: Response) => {
      res.json({
        status: 'healthy',
        uptime: this.getUptime(),
        requestCount: this.requestCount,
        errorCount: this.errorCount,
        targetProfile: this.config.targetProfile,
      });
    });

    // Catch-all proxy route for Appwrite API (using regex to match everything under /v1/)
    this.app.all(/^\/v1\/.*/, async (req: Request, res: Response) => {
      const startTime = Date.now();

      try {
        const targetProfile = getProfile(this.config.targetProfile);
        if (!targetProfile) {
          res.status(500).json({
            error: `Target profile "${this.config.targetProfile}" not found`,
          });
          return;
        }

        // Forward request to target Appwrite server
        const forwardedResponse = await forwardRequest(targetProfile, req);

        // Apply transformations via interceptor
        const { transformedBody, transformationCount } = interceptResponse(
          forwardedResponse.body,
          req.path,
          this.config
        );

        // Log request
        const duration = Date.now() - startTime;
        this.requestCount++;

        if (forwardedResponse.status >= 400) {
          this.errorCount++;
        }

        proxyLogger.log({
          method: req.method,
          path: req.path,
          status: forwardedResponse.status,
          duration,
          transformationCount,
          error: forwardedResponse.status >= 400 ? JSON.stringify(forwardedResponse.body) : undefined,
          requestBody: req.body,
          responseBody: transformedBody,
        });

        // Send response
        res.status(forwardedResponse.status);
        Object.entries(forwardedResponse.headers).forEach(([key, value]) => {
          res.setHeader(key, value);
        });
        res.json(transformedBody);
      } catch (error) {
        const duration = Date.now() - startTime;
        this.requestCount++;
        this.errorCount++;

        const errorMessage = (error as Error).message;
        proxyLogger.log({
          method: req.method,
          path: req.path,
          status: 500,
          duration,
          transformationCount: 0,
          error: errorMessage,
          requestBody: req.body,
        });

        res.status(500).json({
          error: errorMessage,
        });
      }
    });
  }

  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.server = this.app.listen(this.config.proxyPort, () => {
          this.startTime = new Date();
          console.log(`Proxy server started on port ${this.config.proxyPort}`);
          resolve();
        });

        this.server.on('error', (error: any) => {
          if (error.code === 'EADDRINUSE') {
            reject(new Error(`Port ${this.config.proxyPort} is already in use`));
          } else {
            reject(error);
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.server) {
        resolve();
        return;
      }

      this.server.close((error) => {
        if (error) {
          reject(error);
        } else {
          this.server = null;
          this.startTime = null;
          console.log('Proxy server stopped');
          resolve();
        }
      });
    });
  }

  isRunning(): boolean {
    return this.server !== null;
  }

  getUptime(): number {
    if (!this.startTime) return 0;
    return Math.floor((Date.now() - this.startTime.getTime()) / 1000);
  }

  getStats() {
    return {
      requestCount: this.requestCount,
      errorCount: this.errorCount,
      uptime: this.getUptime(),
    };
  }
}
