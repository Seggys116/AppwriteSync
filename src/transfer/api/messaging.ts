/**
 * Messaging Transfer
 *
 * Transfers messaging resources (topics, subscribers, messages) between Appwrite instances.
 * Uses direct database access to preserve all data including timestamps.
 */

import type {
  ProgressCallback,
  IdMapping,
  TopicData,
  SubscriberData,
  MessageData,
  ConflictResolution,
} from '../types.js';
import type { DatabaseConnection } from '../db/connection.js';

/**
 * Read topics from database
 */
export async function readTopics(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<TopicData[]> {
  const tableName = `_${projectInternalId}_topics`;

  try {
    const rows = await db.query(`SELECT * FROM \`${tableName}\``) as TopicData[];

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'topics',
        current: rows.length,
        total: rows.length,
        message: `Read ${rows.length} topics`,
      });
    }

    return rows;
  } catch {
    // Table might not exist
    return [];
  }
}

/**
 * Read subscribers from database
 */
export async function readSubscribers(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<SubscriberData[]> {
  const tableName = `_${projectInternalId}_subscribers`;

  try {
    const rows = await db.query(`SELECT * FROM \`${tableName}\``) as SubscriberData[];

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'subscribers',
        current: rows.length,
        total: rows.length,
        message: `Read ${rows.length} subscribers`,
      });
    }

    return rows;
  } catch {
    // Table might not exist
    return [];
  }
}

/**
 * Read messages from database
 */
export async function readMessages(
  db: DatabaseConnection,
  projectInternalId: string,
  onProgress?: ProgressCallback
): Promise<MessageData[]> {
  const tableName = `_${projectInternalId}_messages`;

  try {
    const rows = await db.query(`SELECT * FROM \`${tableName}\``) as MessageData[];

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'messages',
        current: rows.length,
        total: rows.length,
        message: `Read ${rows.length} messages`,
      });
    }

    return rows;
  } catch {
    // Table might not exist
    return [];
  }
}

/**
 * Write topics to database
 */
export async function writeTopics(
  db: DatabaseConnection,
  projectInternalId: string,
  topics: TopicData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_topics`;

  for (let i = 0; i < topics.length; i++) {
    const topic = topics[i];

    // Check if exists
    const existing = await db.query(
      `SELECT _uid FROM \`${tableName}\` WHERE _uid = ?`,
      [topic._uid]
    ) as Array<{ _uid: string }>;

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        continue;
      }
      // Overwrite - delete first
      await db.query(`DELETE FROM \`${tableName}\` WHERE _uid = ?`, [topic._uid]);
    }

    // Insert
    const subscribeJson = JSON.stringify(topic.subscribe || []);

    await db.query(
      `INSERT INTO \`${tableName}\` (_uid, _createdAt, _updatedAt, name, description, subscribe)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        topic._uid,
        topic._createdAt,
        topic._updatedAt,
        topic.name,
        topic.description || '',
        subscribeJson,
      ]
    );

    // Track ID mapping
    idMapping.topics.set(topic._uid, topic._uid);

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'topics',
        current: i + 1,
        total: topics.length,
        message: `Wrote topic: ${topic.name}`,
      });
    }
  }
}

/**
 * Write subscribers to database
 */
export async function writeSubscribers(
  db: DatabaseConnection,
  projectInternalId: string,
  subscribers: SubscriberData[],
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_subscribers`;

  for (let i = 0; i < subscribers.length; i++) {
    const sub = subscribers[i];

    // Check if topic was transferred
    const destTopicId = idMapping.topics.get(sub.topicId);
    if (!destTopicId) continue;

    // Check if user was transferred
    const destUserId = idMapping.users.get(sub.userId);
    if (!destUserId) continue;

    // Check if exists
    const existing = await db.query(
      `SELECT _uid FROM \`${tableName}\` WHERE _uid = ?`,
      [sub._uid]
    ) as Array<{ _uid: string }>;

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        continue;
      }
      await db.query(`DELETE FROM \`${tableName}\` WHERE _uid = ?`, [sub._uid]);
    }

    // Insert
    await db.query(
      `INSERT INTO \`${tableName}\` (_uid, _createdAt, _updatedAt, topicId, topicInternalId, userId, userInternalId, targetId, targetInternalId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sub._uid,
        sub._createdAt,
        sub._updatedAt,
        sub.topicId,
        sub.topicInternalId,
        sub.userId,
        sub.userInternalId,
        sub.targetId,
        sub.targetInternalId,
      ]
    );

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'subscribers',
        current: i + 1,
        total: subscribers.length,
        message: `Wrote subscriber ${i + 1}/${subscribers.length}`,
      });
    }
  }
}

/**
 * Write messages to database
 */
export async function writeMessages(
  db: DatabaseConnection,
  projectInternalId: string,
  messages: MessageData[],
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<void> {
  const tableName = `_${projectInternalId}_messages`;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];

    // Check if exists
    const existing = await db.query(
      `SELECT _uid FROM \`${tableName}\` WHERE _uid = ?`,
      [msg._uid]
    ) as Array<{ _uid: string }>;

    if (existing.length > 0) {
      if (conflictResolution === 'skip') {
        continue;
      }
      await db.query(`DELETE FROM \`${tableName}\` WHERE _uid = ?`, [msg._uid]);
    }

    // Insert
    await db.query(
      `INSERT INTO \`${tableName}\` (
        _uid, _createdAt, _updatedAt, providerId, providerInternalId, providerType,
        scheduledAt, deliveredAt, deliveryErrors, topics, users, targets, data, status, search
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        msg._uid,
        msg._createdAt,
        msg._updatedAt,
        msg.providerId,
        msg.providerInternalId,
        msg.providerType,
        msg.scheduledAt,
        msg.deliveredAt,
        JSON.stringify(msg.deliveryErrors || []),
        JSON.stringify(msg.topics || []),
        JSON.stringify(msg.users || []),
        JSON.stringify(msg.targets || []),
        JSON.stringify(msg.data || {}),
        msg.status,
        msg.search || '',
      ]
    );

    if (onProgress) {
      onProgress({
        phase: 'data',
        resource: 'messages',
        current: i + 1,
        total: messages.length,
        message: `Wrote message ${i + 1}/${messages.length}`,
      });
    }
  }
}

/**
 * Transfer all messaging data
 */
export async function transferMessaging(
  sourceDb: DatabaseConnection,
  destDb: DatabaseConnection,
  srcProjectInternalId: string,
  destProjectInternalId: string,
  idMapping: IdMapping,
  conflictResolution: ConflictResolution,
  onProgress?: ProgressCallback
): Promise<{
  topics: number;
  subscribers: number;
  messages: number;
}> {
  const result = { topics: 0, subscribers: 0, messages: 0 };

  // Read topics
  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'topics',
      current: 0,
      total: 0,
      message: 'Reading topics...',
    });
  }

  const topics = await readTopics(sourceDb, srcProjectInternalId, onProgress);
  if (topics.length > 0) {
    await writeTopics(destDb, destProjectInternalId, topics, idMapping, conflictResolution, onProgress);
    result.topics = topics.length;
  }

  // Read subscribers
  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'subscribers',
      current: 0,
      total: 0,
      message: 'Reading subscribers...',
    });
  }

  const subscribers = await readSubscribers(sourceDb, srcProjectInternalId, onProgress);
  if (subscribers.length > 0) {
    await writeSubscribers(destDb, destProjectInternalId, subscribers, idMapping, conflictResolution, onProgress);
    result.subscribers = subscribers.length;
  }

  // Read messages
  if (onProgress) {
    onProgress({
      phase: 'data',
      resource: 'messages',
      current: 0,
      total: 0,
      message: 'Reading messages...',
    });
  }

  const messages = await readMessages(sourceDb, srcProjectInternalId, onProgress);
  if (messages.length > 0) {
    await writeMessages(destDb, destProjectInternalId, messages, conflictResolution, onProgress);
    result.messages = messages.length;
  }

  return result;
}
