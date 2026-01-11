import blessed from 'blessed';
import { theme } from '../theme.js';
import { loadConfig } from '../../config/config.js';

export type MainMenuAction = 'start_sync' | 'direct_transfer' | 'validate_projects' | 'manage_profiles' | 'appwrite_proxy' | 'quit';

export interface MainMenuResult {
  action: MainMenuAction;
}

export function showMainMenu(screen: blessed.Widgets.Screen): Promise<MainMenuResult> {
  return new Promise((resolve) => {
    const config = loadConfig();

    // Clear all existing children
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    // Title box
    blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: 50,
      height: 5,
      content: `
{center}{bold}{cyan-fg}APPWRITE SYNC{/cyan-fg}{/bold}{/center}
{center}{gray-fg}One-way project synchronization{/gray-fg}{/center}`,
      tags: true,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
      },
    });

    // Menu options
    const menuBox = blessed.list({
      parent: screen,
      label: ' Menu ',
      top: 7,
      left: 'center',
      width: 50,
      height: 10,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
        selected: {
          bg: theme.primary,
          fg: 'black',
          bold: true,
        },
        item: {
          fg: theme.label,
        },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: [
        '  [1] Start New Sync',
        '  [2] Direct Database Transfer',
        '  [3] Validate Projects',
        '  [4] Manage Profiles',
        '  [5] Appwrite Proxy',
        '  [q] Quit',
      ],
      tags: true,
    });

    // Last used info
    if (config.lastUsed.source && config.lastUsed.destination) {
      blessed.box({
        parent: screen,
        top: 18,
        left: 'center',
        width: 50,
        height: 3,
        content: `{center}{gray-fg}Last sync: ${config.lastUsed.source} -> ${config.lastUsed.destination}{/gray-fg}{/center}`,
        tags: true,
        border: { type: 'line' },
        style: {
          border: { fg: theme.muted },
        },
      });
    }

    // Help text
    blessed.text({
      parent: screen,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Use arrow keys to navigate, Enter to select, q to quit{/gray-fg}',
      tags: true,
    });

    menuBox.focus();
    screen.render();

    // Handle selection
    menuBox.on('select', (_, index) => {
      const actions: MainMenuAction[] = ['start_sync', 'direct_transfer', 'validate_projects', 'manage_profiles', 'appwrite_proxy', 'quit'];
      resolve({ action: actions[index] });
    });

    // Keyboard shortcuts
    screen.key(['1'], () => resolve({ action: 'start_sync' }));
    screen.key(['2'], () => resolve({ action: 'direct_transfer' }));
    screen.key(['3'], () => resolve({ action: 'validate_projects' }));
    screen.key(['4'], () => resolve({ action: 'manage_profiles' }));
    screen.key(['5'], () => resolve({ action: 'appwrite_proxy' }));
    screen.key(['q', 'Q'], () => resolve({ action: 'quit' }));
  });
}
