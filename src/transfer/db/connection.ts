/**
 * MariaDB Connection Manager
 *
 * Handles direct database connections for data transfer operations.
 * Provides connection pooling, transaction support, and version detection.
 */

import mysql, { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { DatabaseConfig, AppwriteVersion } from '../types.js';

/**
 * Database connection manager with pooling
 */
export class DatabaseConnection {
  private pool: Pool | null = null;
  private config: DatabaseConfig;
  private detectedVersion: AppwriteVersion | null = null;

  constructor(config: DatabaseConfig) {
    this.config = config;
  }

  /**
   * Initialize connection pool
   */
  async connect(): Promise<void> {
    this.pool = mysql.createPool({
      host: this.config.host,
      port: this.config.port,
      user: this.config.user,
      password: this.config.password,
      database: this.config.database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
      // Handle DATETIME(3) properly
      dateStrings: false,
      timezone: 'Z',
    });

    // Test connection
    const connection = await this.pool.getConnection();
    connection.release();
  }

  /**
   * Close all connections
   */
  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  /**
   * Get a connection from the pool
   */
  async getConnection(): Promise<PoolConnection> {
    if (!this.pool) {
      throw new Error('Database not connected. Call connect() first.');
    }
    return this.pool.getConnection();
  }

  /**
   * Execute a query
   */
  async query<T extends RowDataPacket[]>(
    sql: string,
    params?: unknown[]
  ): Promise<T> {
    if (!this.pool) {
      throw new Error('Database not connected. Call connect() first.');
    }
    const [rows] = await this.pool.query<T>(sql, params);
    return rows;
  }

  /**
   * Execute an insert/update/delete
   */
  async execute(
    sql: string,
    params?: unknown[]
  ): Promise<ResultSetHeader> {
    if (!this.pool) {
      throw new Error('Database not connected. Call connect() first.');
    }
    const [result] = await this.pool.execute<ResultSetHeader>(sql, params);
    return result;
  }

  /**
   * Execute multiple queries in a transaction
   */
  async transaction<T>(
    callback: (connection: PoolConnection) => Promise<T>
  ): Promise<T> {
    const connection = await this.getConnection();
    try {
      await connection.beginTransaction();
      const result = await callback(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  /**
   * Detect Appwrite version by checking database schema
   */
  async detectVersion(): Promise<AppwriteVersion> {
    if (this.detectedVersion) {
      return this.detectedVersion;
    }

    // Check the _id column type in any internal collection
    // v0.69 (1.7.4) uses INT(11), v3.x (1.8.1) uses BIGINT
    const result = await this.query<RowDataPacket[]>(`
      SELECT COLUMN_TYPE
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME LIKE '%_metadata'
        AND COLUMN_NAME = '_id'
      LIMIT 1
    `, [this.config.database]);

    if (result.length === 0) {
      // Try another approach - check for _metadata table existence
      const tables = await this.query<RowDataPacket[]>(`
        SHOW TABLES LIKE '%_metadata'
      `);

      if (tables.length === 0) {
        throw new Error('Could not detect Appwrite version - no metadata tables found');
      }

      // Default to newer version if we can't determine
      this.detectedVersion = '1.8.1';
      return this.detectedVersion;
    }

    const columnType = result[0].COLUMN_TYPE as string;

    // BIGINT indicates v3.x (1.8.1), INT indicates v0.69 (1.7.4)
    if (columnType.toLowerCase().includes('bigint')) {
      this.detectedVersion = '1.8.1';
    } else {
      this.detectedVersion = '1.7.4';
    }

    return this.detectedVersion;
  }

  /**
   * Test connection and return basic info
   */
  async testConnection(): Promise<{
    connected: boolean;
    version: string;
    appwriteVersion: AppwriteVersion;
    database: string;
    tables: number;
  }> {
    try {
      // Get MariaDB version
      const versionResult = await this.query<RowDataPacket[]>(
        'SELECT VERSION() as version'
      );
      const dbVersion = versionResult[0]?.version || 'unknown';

      // Get table count
      const tableResult = await this.query<RowDataPacket[]>(`
        SELECT COUNT(*) as count
        FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_SCHEMA = ?
      `, [this.config.database]);
      const tableCount = tableResult[0]?.count || 0;

      // Detect Appwrite version
      const appwriteVersion = await this.detectVersion();

      return {
        connected: true,
        version: dbVersion,
        appwriteVersion,
        database: this.config.database,
        tables: tableCount,
      };
    } catch (error) {
      throw new Error(`Connection test failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * List all projects (from console database)
   */
  async listProjects(): Promise<Array<{
    id: string;
    internalId: string;
    name: string;
    teamId: string;
  }>> {
    // Projects are stored in the console database's projects table
    const idField = (await this.detectVersion()) === '1.8.1' ? '_uid' : '_uid';

    const projects = await this.query<RowDataPacket[]>(`
      SELECT
        _uid as id,
        _id as internalId,
        name,
        teamId
      FROM \`_console_projects\`
      ORDER BY name
    `);

    return projects.map(p => ({
      id: p.id,
      internalId: String(p.internalId),
      name: p.name,
      teamId: p.teamId,
    }));
  }

  /**
   * Get namespace prefix for project tables
   */
  getProjectNamespace(projectInternalId: string): string {
    return `_${projectInternalId}`;
  }

  /**
   * List all tables for a project
   */
  async listProjectTables(projectInternalId: string): Promise<string[]> {
    const prefix = this.getProjectNamespace(projectInternalId);

    const tables = await this.query<RowDataPacket[]>(`
      SELECT TABLE_NAME
      FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME LIKE ?
      ORDER BY TABLE_NAME
    `, [this.config.database, `${prefix}_%`]);

    return tables.map(t => t.TABLE_NAME);
  }

  /**
   * Get row count for a table
   */
  async getTableRowCount(tableName: string): Promise<number> {
    const result = await this.query<RowDataPacket[]>(
      `SELECT COUNT(*) as count FROM \`${tableName}\``
    );
    return result[0]?.count || 0;
  }

  /**
   * Check if a table exists
   */
  async tableExists(tableName: string): Promise<boolean> {
    const result = await this.query<RowDataPacket[]>(`
      SELECT COUNT(*) as count
      FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME = ?
    `, [this.config.database, tableName]);
    return result[0]?.count > 0;
  }

  /**
   * Get table column information
   */
  async getTableColumns(tableName: string): Promise<Array<{
    name: string;
    type: string;
    nullable: boolean;
    default: unknown;
    key: string;
  }>> {
    const columns = await this.query<RowDataPacket[]>(`
      SELECT
        COLUMN_NAME as name,
        COLUMN_TYPE as type,
        IS_NULLABLE as nullable,
        COLUMN_DEFAULT as \`default\`,
        COLUMN_KEY as \`key\`
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME = ?
      ORDER BY ORDINAL_POSITION
    `, [this.config.database, tableName]);

    return columns.map(c => ({
      name: c.name,
      type: c.type,
      nullable: c.nullable === 'YES',
      default: c.default,
      key: c.key,
    }));
  }

  /**
   * Get the internal ID field name based on version
   */
  getInternalIdField(): string {
    // Both versions use _id for the auto-increment primary key
    // The difference is the Document class property name ($internalId vs $sequence)
    return '_id';
  }

  /**
   * Get the document ID field name (always _uid)
   */
  getDocumentIdField(): string {
    return '_uid';
  }

  /**
   * Get database internal IDs from the databases table
   * Maps API database ID (_uid) to internal ID (_id)
   */
  async getDatabaseInternalIds(projectInternalId: string): Promise<Map<string, string>> {
    const databasesTable = `_${projectInternalId}_databases`;
    const mapping = new Map<string, string>();

    const exists = await this.tableExists(databasesTable);
    if (!exists) {
      return mapping;
    }

    const databases = await this.query<RowDataPacket[]>(`
      SELECT _uid, _id
      FROM \`${databasesTable}\`
    `);

    for (const db of databases) {
      mapping.set(db._uid, String(db._id));
    }

    return mapping;
  }

  /**
   * Get collection internal IDs for a specific database
   * Maps API collection ID (_uid) to internal ID (_id)
   *
   * Collections are stored in: _{projectInternalId}_database_{databaseInternalId}
   * Documents are stored in: _{projectInternalId}_database_{databaseInternalId}_collection_{collectionInternalId}
   */
  async getCollectionInternalIds(
    projectInternalId: string,
    databaseInternalId: string
  ): Promise<Map<string, string>> {
    // Collections for a database are stored in: _{projectInternalId}_database_{databaseInternalId}
    const collectionsTable = `_${projectInternalId}_database_${databaseInternalId}`;
    const mapping = new Map<string, string>();

    const exists = await this.tableExists(collectionsTable);
    if (!exists) {
      return mapping;
    }

    const collections = await this.query<RowDataPacket[]>(`
      SELECT _uid, _id
      FROM \`${collectionsTable}\`
    `);

    for (const coll of collections) {
      mapping.set(coll._uid, String(coll._id));
    }

    return mapping;
  }
}

/**
 * Create and connect a database connection
 */
export async function createConnection(config: DatabaseConfig): Promise<DatabaseConnection> {
  const connection = new DatabaseConnection(config);
  await connection.connect();
  return connection;
}
