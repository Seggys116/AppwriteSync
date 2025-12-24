import { Client as ClientNew, Databases as DatabasesNew, Storage as StorageNew } from 'node-appwrite';
// @ts-ignore - aliased package
import { Client as ClientOld, Databases as DatabasesOld, Storage as StorageOld } from 'node-appwrite-source';
import { Profile } from '../config/config.js';

export interface AppwriteClients {
  client: ClientNew | ClientOld;
  databases: DatabasesNew | DatabasesOld;
  storage: StorageNew | StorageOld;
  isNew: boolean;
}

export function createClient(profile: Profile): AppwriteClients {
  if (profile.version === 'new') {
    const client = new ClientNew()
      .setEndpoint(profile.endpoint)
      .setProject(profile.projectId)
      .setKey(profile.apiKey);

    return {
      client,
      databases: new DatabasesNew(client),
      storage: new StorageNew(client),
      isNew: true,
    };
  } else {
    const client = new ClientOld()
      .setEndpoint(profile.endpoint)
      .setProject(profile.projectId)
      .setKey(profile.apiKey);

    return {
      client,
      databases: new DatabasesOld(client),
      storage: new StorageOld(client),
      isNew: false,
    };
  }
}

export async function testConnection(profile: Profile): Promise<{ success: boolean; error?: string }> {
  try {
    const { databases } = createClient(profile);
    // Try to list databases to verify connection
    await databases.list();
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}
