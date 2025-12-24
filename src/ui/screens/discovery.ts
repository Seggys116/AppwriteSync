import blessed from 'blessed';
import { theme } from '../theme.js';
import { AppwriteClients } from '../../appwrite/client.js';
import { discoverSource, discoverDestination, DiscoveryCallbacks } from '../../sync/discovery.js';
import { DiscoveryResult } from '../../sync/types.js';

export interface DiscoveryScreenResult {
  cancelled: boolean;
  sourceDiscovery?: DiscoveryResult;
  destDiscovery?: DiscoveryResult;
}

export async function showDiscoveryScreen(
  screen: blessed.Widgets.Screen,
  sourceClients: AppwriteClients,
  destClients: AppwriteClients,
  sourceName: string,
  destName: string
): Promise<DiscoveryScreenResult> {
  return new Promise(async (resolve) => {
    // Clear all existing children
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const container = blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: '90%',
      height: '90%',
      label: ' Discovery ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true },
      },
    });

    // Source panel
    const sourcePanel = blessed.box({
      parent: container,
      label: ` Source: ${sourceName} `,
      top: 1,
      left: 1,
      width: '48%',
      height: '80%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary },
      },
      scrollable: true,
      alwaysScroll: true,
      tags: true,
    });

    // Destination panel
    const destPanel = blessed.box({
      parent: container,
      label: ` Destination: ${destName} `,
      top: 1,
      right: 1,
      width: '48%',
      height: '80%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success },
      },
      scrollable: true,
      alwaysScroll: true,
      tags: true,
    });

    // Status bar
    const statusBar = blessed.box({
      parent: container,
      bottom: 1,
      left: 1,
      width: '98%',
      height: 3,
      content: '{yellow-fg}Discovering source...{/yellow-fg}',
      tags: true,
    });

    screen.render();

    let sourceContent = '';
    let destContent = '';

    const updateSourcePanel = (text: string) => {
      sourceContent = text;
      sourcePanel.setContent(text);
      screen.render();
    };

    const updateDestPanel = (text: string) => {
      destContent = text;
      destPanel.setContent(text);
      screen.render();
    };

    const updateStatus = (text: string) => {
      statusBar.setContent(text);
      screen.render();
    };

    // Discover source
    const sourceCallbacks: DiscoveryCallbacks = {
      onDatabaseFound: (name, index, total) => {
        updateSourcePanel(sourceContent + `\n{cyan-fg}Database:{/cyan-fg} ${name} (${index}/${total})`);
      },
      onCollectionFound: (dbName, collName) => {
        updateSourcePanel(sourceContent + `\n  {gray-fg}Collection:{/gray-fg} ${collName}`);
      },
      onBucketFound: (name, index, total) => {
        updateSourcePanel(sourceContent + `\n{cyan-fg}Bucket:{/cyan-fg} ${name} (${index}/${total})`);
      },
      onProgress: (message) => {
        updateStatus(`{yellow-fg}Source: ${message}{/yellow-fg}`);
      },
    };

    let sourceDiscovery: DiscoveryResult;
    let destDiscovery: DiscoveryResult;

    try {
      sourceContent = '{bold}Discovering...{/bold}\n';
      sourceDiscovery = await discoverSource(sourceClients, sourceCallbacks);

      // Show summary
      sourceContent += `\n{green-fg}--- Summary ---{/green-fg}` +
        `\nDatabases: ${sourceDiscovery.totalDatabases}` +
        `\nCollections: ${sourceDiscovery.totalCollections}` +
        `\nDocuments: ${sourceDiscovery.totalDocuments}` +
        `\nBuckets: ${sourceDiscovery.totalBuckets}` +
        `\nFiles: ${sourceDiscovery.totalFiles}`;
      updateSourcePanel(sourceContent);
    } catch (error) {
      updateSourcePanel(`{red-fg}Error: ${(error as Error).message}{/red-fg}`);
      updateStatus(`{red-fg}Source discovery failed. Press Esc to go back.{/red-fg}`);
      screen.key(['escape'], () => resolve({ cancelled: true }));
      return;
    }

    // Discover destination
    const destCallbacks: DiscoveryCallbacks = {
      onDatabaseFound: (name, index, total) => {
        updateDestPanel(destContent + `\n{cyan-fg}Database:{/cyan-fg} ${name} (${index}/${total})`);
      },
      onCollectionFound: (dbName, collName) => {
        updateDestPanel(destContent + `\n  {gray-fg}Collection:{/gray-fg} ${collName}`);
      },
      onBucketFound: (name, index, total) => {
        updateDestPanel(destContent + `\n{cyan-fg}Bucket:{/cyan-fg} ${name} (${index}/${total})`);
      },
      onProgress: (message) => {
        updateStatus(`{yellow-fg}Destination: ${message}{/yellow-fg}`);
      },
    };

    try {
      destContent = '{bold}Discovering...{/bold}\n';
      destDiscovery = await discoverDestination(destClients, destCallbacks);

      // Show summary
      destContent += `\n{green-fg}--- Summary ---{/green-fg}` +
        `\nDatabases: ${destDiscovery.totalDatabases}` +
        `\nCollections: ${destDiscovery.totalCollections}` +
        `\nDocuments: ${destDiscovery.totalDocuments}` +
        `\nBuckets: ${destDiscovery.totalBuckets}` +
        `\nFiles: ${destDiscovery.totalFiles}`;
      updateDestPanel(destContent);
    } catch (error) {
      updateDestPanel(`{red-fg}Error: ${(error as Error).message}{/red-fg}`);
      updateStatus(`{red-fg}Destination discovery failed. Press Esc to go back.{/red-fg}`);
      screen.key(['escape'], () => resolve({ cancelled: true }));
      return;
    }

    updateStatus('{green-fg}Discovery complete!{/green-fg} Press Enter to continue, Esc to cancel.');

    screen.key(['enter'], () => {
      resolve({
        cancelled: false,
        sourceDiscovery,
        destDiscovery,
      });
    });

    screen.key(['escape'], () => resolve({ cancelled: true }));
  });
}
