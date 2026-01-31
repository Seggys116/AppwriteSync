/**
 * Resource Selection Screen
 *
 * Allows the user to select which resources to transfer.
 * Multiple categories: Schema (via API), User Data, Project Config, Functions/Sites, Files
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { ResourceSelection, InstanceConfig } from '../../../transfer/types.js';

export interface ResourceSelectResult {
  cancelled: boolean;
  resources?: ResourceSelection;
  conflictResolution?: 'skip' | 'overwrite';
  preserveIds?: boolean;
  preserveTimestamps?: boolean;
}

export interface CryptoDisplayInfo {
  sourceKey?: string;
  destKey?: string;
}

/**
 * Normalize key to show what will be used (first 4 chars + length)
 */
function formatKeyInfo(key: string | undefined): string {
  if (!key) return '{red-fg}NOT SET{/red-fg}';
  const trimmed = key.trim();
  const len = Buffer.from(trimmed, 'utf8').length;
  const preview = trimmed.substring(0, 4);

  let color = 'green';
  let note = '';
  if (len < 16) {
    color = 'yellow';
    note = ` (padded to 16)`;
  } else if (len > 16) {
    color = 'yellow';
    note = ` (truncated to 16)`;
  }

  return `{${color}-fg}${preview}****{/${color}-fg} ${len}b${note}`;
}

interface ResourceOption {
  key: keyof ResourceSelection;
  label: string;
  desc: string;
  category: 'schema' | 'data' | 'config' | 'compute' | 'files';
}

const resourceOptions: ResourceOption[] = [
  // Schema (via API)
  { key: 'databases', label: 'Databases', desc: 'Database schemas', category: 'schema' },
  { key: 'collections', label: 'Collections', desc: 'Collection schemas', category: 'schema' },
  { key: 'attributes', label: 'Attributes', desc: 'Attribute definitions', category: 'schema' },
  { key: 'indexes', label: 'Indexes', desc: 'Index definitions', category: 'schema' },
  { key: 'buckets', label: 'Buckets', desc: 'Storage buckets', category: 'schema' },

  // User Data (via DB)
  { key: 'users', label: 'Users', desc: 'Users with passwords', category: 'data' },
  { key: 'sessions', label: 'Sessions', desc: 'Sessions with secrets', category: 'data' },
  { key: 'authenticators', label: 'Authenticators', desc: 'TOTP/MFA data', category: 'data' },
  { key: 'identities', label: 'Identities', desc: 'OAuth identities', category: 'data' },
  { key: 'tokens', label: 'Tokens', desc: 'Auth/reset tokens', category: 'data' },
  { key: 'targets', label: 'Targets', desc: 'Push notification targets', category: 'data' },
  { key: 'challenges', label: 'Challenges', desc: 'MFA challenges', category: 'data' },
  { key: 'teams', label: 'Teams', desc: 'Team definitions', category: 'data' },
  { key: 'memberships', label: 'Memberships', desc: 'Team memberships', category: 'data' },
  { key: 'documents', label: 'Documents', desc: 'All document data', category: 'data' },
  { key: 'fileMetadata', label: 'File Metadata', desc: 'File records in DB', category: 'data' },
  { key: 'messages', label: 'Messages', desc: 'Topics, subscribers', category: 'data' },
  { key: 'permissions', label: 'Permissions', desc: 'All _perms tables', category: 'data' },

  // Project Config (via DB)
  { key: 'oAuthProviders', label: 'OAuth Providers', desc: 'OAuth config', category: 'config' },
  { key: 'projectSettings', label: 'Project Settings', desc: 'Auth/services config', category: 'config' },
  { key: 'platforms', label: 'Platforms', desc: 'iOS/Android/Web', category: 'config' },
  { key: 'keys', label: 'API Keys', desc: 'API keys with scopes', category: 'config' },
  { key: 'devKeys', label: 'Dev Keys', desc: 'Dev API keys', category: 'config' },
  { key: 'webhooks', label: 'Webhooks', desc: 'Project webhooks', category: 'config' },
  { key: 'rules', label: 'Domain Rules', desc: 'Domain routing', category: 'config' },
  { key: 'messagingProviders', label: 'Msg Providers', desc: 'SMS/Email/Push', category: 'config' },

  // Functions/Sites (via DB)
  { key: 'functions', label: 'Functions', desc: 'Function definitions', category: 'compute' },
  { key: 'sites', label: 'Sites', desc: 'Site definitions', category: 'compute' },
  { key: 'variables', label: 'Variables', desc: 'Env variables', category: 'compute' },
  { key: 'schedules', label: 'Schedules', desc: 'Cron schedules', category: 'compute' },
  { key: 'installations', label: 'Installations', desc: 'VCS connections', category: 'compute' },
  { key: 'repositories', label: 'Repositories', desc: 'Git repos', category: 'compute' },

  // Stats (via DB)
  { key: 'stats', label: 'Stats', desc: 'Usage statistics', category: 'data' },

  // Files (via API with timestamp fix)
  { key: 'files', label: 'Files', desc: 'Upload files via API', category: 'files' },
];

/**
 * Show resource selection screen
 */
export async function showResourceSelect(
  screen: blessed.Widgets.Screen,
  projectName: string,
  cryptoInfo?: CryptoDisplayInfo
): Promise<ResourceSelectResult> {
  return new Promise((resolve) => {
    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const container = blessed.box({
      parent: screen,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      label: ` Transfer Resources for "${projectName}" `,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Selected state - ALL options enabled by default
    const selected: Record<string, boolean> = {};
    resourceOptions.forEach(opt => {
      selected[opt.key] = true;
    });

    // Layout: 3 columns
    // Col 1: Schema (top) + Compute (bottom)
    // Col 2: Data (full height)
    // Col 3: Config (top) + Files (bottom)

    const schemaBox = blessed.box({
      parent: container,
      label: ' Schema (API) ',
      top: 1,
      left: 1,
      width: '24%',
      height: 9,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary, bold: true } as any,
      },
    });

    const computeBox = blessed.box({
      parent: container,
      label: ' Compute (DB) ',
      top: 10,
      left: 1,
      width: '24%',
      height: 9,
      border: { type: 'line' },
      style: {
        border: { fg: theme.warning },
        label: { fg: theme.warning, bold: true } as any,
      },
    });

    const dataBox = blessed.box({
      parent: container,
      label: ' User Data (DB) ',
      top: 1,
      left: '26%',
      width: '24%',
      height: 18,
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success, bold: true } as any,
      },
    });

    const configBox = blessed.box({
      parent: container,
      label: ' Config (DB) ',
      top: 1,
      left: '51%',
      width: '24%',
      height: 12,
      border: { type: 'line' },
      style: {
        border: { fg: 'magenta' },
        label: { fg: 'magenta', bold: true } as any,
      },
    });

    const filesBox = blessed.box({
      parent: container,
      label: ' Files (API) ',
      top: 1,
      right: 1,
      width: '24%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: 'cyan' },
        label: { fg: 'cyan', bold: true } as any,
      },
    });

    // Info box for files
    blessed.box({
      parent: container,
      top: 6,
      right: 1,
      width: '24%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
      },
      content: '{gray-fg}Files downloaded from\nsource, uploaded to dest.\nTimestamps fixed in DB.{/gray-fg}',
      tags: true,
    });

    // Crypto info box - shows key status
    const cryptoBox = blessed.box({
      parent: container,
      top: 11,
      right: 1,
      width: '24%',
      height: 7,
      border: { type: 'line' },
      style: {
        border: { fg: cryptoInfo?.sourceKey && cryptoInfo?.destKey ? theme.success : 'red' },
        label: { fg: cryptoInfo?.sourceKey && cryptoInfo?.destKey ? theme.success : 'red', bold: true } as any,
      },
      label: ' Encryption Keys ',
      tags: true,
    });

    // Build crypto status content
    let cryptoContent = '';
    if (cryptoInfo) {
      cryptoContent += `{cyan-fg}Source:{/cyan-fg}\n  ${formatKeyInfo(cryptoInfo.sourceKey)}\n`;
      cryptoContent += `{cyan-fg}Dest:{/cyan-fg}\n  ${formatKeyInfo(cryptoInfo.destKey)}`;
    } else {
      cryptoContent = '{red-fg}No keys configured.\nEncrypted fields will\nfail to transfer.{/red-fg}';
    }
    cryptoBox.setContent(cryptoContent);

    // Helper to format option items
    const formatItem = (opt: ResourceOption) => {
      const checkbox = selected[opt.key] ? '{green-fg}[x]{/green-fg}' : '[ ]';
      return `${checkbox} ${opt.label.padEnd(12)} {gray-fg}${opt.desc}{/gray-fg}`;
    };

    // Create lists for each category
    const schemaItems = resourceOptions.filter(o => o.category === 'schema');
    const dataItems = resourceOptions.filter(o => o.category === 'data');
    const configItems = resourceOptions.filter(o => o.category === 'config');
    const computeItems = resourceOptions.filter(o => o.category === 'compute');
    const fileItems = resourceOptions.filter(o => o.category === 'files');

    const schemaList = blessed.list({
      parent: schemaBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      style: {
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: schemaItems.map(formatItem),
      tags: true,
    });

    const computeList = blessed.list({
      parent: computeBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      style: {
        selected: { bg: theme.warning, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: computeItems.map(formatItem),
      tags: true,
    });

    const dataList = blessed.list({
      parent: dataBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      style: {
        selected: { bg: theme.success, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: dataItems.map(formatItem),
      tags: true,
    });

    const configList = blessed.list({
      parent: configBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      style: {
        selected: { bg: 'magenta', fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: configItems.map(formatItem),
      tags: true,
    });

    const filesList = blessed.list({
      parent: filesBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      style: {
        selected: { bg: 'cyan', fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: fileItems.map(formatItem),
      tags: true,
    });

    // Update list items when toggled
    const updateItem = (list: blessed.Widgets.ListElement, items: ResourceOption[], index: number) => {
      const opt = items[index];
      (list as any).setItem(index, formatItem(opt));
      screen.render();
    };

    // Toggle handlers
    const addToggleHandler = (list: blessed.Widgets.ListElement, items: ResourceOption[]) => {
      list.key(['space'], () => {
        const idx = (list as any).selected as number;
        const opt = items[idx];
        selected[opt.key] = !selected[opt.key];
        updateItem(list, items, idx);
      });
    };

    addToggleHandler(schemaList, schemaItems);
    addToggleHandler(computeList, computeItems);
    addToggleHandler(dataList, dataItems);
    addToggleHandler(configList, configItems);
    addToggleHandler(filesList, fileItems);

    // Options section
    const optionsBox = blessed.box({
      parent: container,
      label: ' Transfer Options ',
      top: 20,
      left: 1,
      width: '65%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
      },
    });

    // Conflict resolution
    blessed.text({
      parent: optionsBox,
      top: 0,
      left: 1,
      content: 'Conflict Resolution:',
      style: { fg: theme.label },
    });

    let conflictResolution: 'skip' | 'overwrite' = 'overwrite';

    const conflictList = blessed.list({
      parent: optionsBox,
      top: 0,
      left: 22,
      width: 16,
      height: 3,
      style: {
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: ['Skip', 'Overwrite'],
    });

    // Default to Overwrite (index 1)
    conflictList.select(1);

    conflictList.on('select item', (_, index) => {
      conflictResolution = index === 0 ? 'skip' : 'overwrite';
    });

    // Checkboxes for other options
    let preserveTimestamps = true;

    blessed.text({
      parent: optionsBox,
      top: 0,
      left: 45,
      content: '{green-fg}[x]{/green-fg} Preserve timestamps',
      tags: true,
    });

    // Preset buttons
    const presetBox = blessed.box({
      parent: container,
      label: ' Presets ',
      top: 20,
      right: 1,
      width: '32%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
        label: { fg: theme.muted } as any,
      },
    });

    const schemaOnlyBtn = createButton(presetBox, 'Schema', theme.primary, { top: 1, left: 1 });
    const dataOnlyBtn = createButton(presetBox, 'Data', theme.success, { top: 1, left: 12 });
    const allBtn = createButton(presetBox, 'All', theme.warning, { top: 1, left: 21 });
    const noneBtn = createButton(presetBox, 'None', theme.muted, { top: 1, left: 29 });

    // Apply preset function - updates all lists
    const updateAllLists = () => {
      schemaItems.forEach((_, i) => updateItem(schemaList, schemaItems, i));
      computeItems.forEach((_, i) => updateItem(computeList, computeItems, i));
      dataItems.forEach((_, i) => updateItem(dataList, dataItems, i));
      configItems.forEach((_, i) => updateItem(configList, configItems, i));
      fileItems.forEach((_, i) => updateItem(filesList, fileItems, i));
    };

    const applyPreset = (preset: Partial<Record<string, boolean>>) => {
      Object.assign(selected, preset);
      updateAllLists();
    };

    schemaOnlyBtn.on('press', () => {
      // Schema only - disable everything else
      resourceOptions.forEach(opt => { selected[opt.key] = false; });
      selected.databases = true;
      selected.collections = true;
      selected.attributes = true;
      selected.indexes = true;
      selected.buckets = true;
      updateAllLists();
    });

    dataOnlyBtn.on('press', () => {
      // Data only - users, documents, etc.
      resourceOptions.forEach(opt => { selected[opt.key] = false; });
      selected.users = true;
      selected.sessions = true;
      selected.authenticators = true;
      selected.identities = true;
      selected.tokens = true;
      selected.targets = true;
      selected.challenges = true;
      selected.teams = true;
      selected.memberships = true;
      selected.documents = true;
      selected.fileMetadata = true;
      selected.messages = true;
      selected.permissions = true;
      updateAllLists();
    });

    allBtn.on('press', () => {
      resourceOptions.forEach(opt => { selected[opt.key] = true; });
      updateAllLists();
    });

    noneBtn.on('press', () => {
      resourceOptions.forEach(opt => { selected[opt.key] = false; });
      updateAllLists();
    });

    // Action buttons
    const startBtn = createButton(container, 'Start Transfer', theme.success, { bottom: 2, left: 2 });
    const cancelBtn = createButton(container, 'Cancel', theme.muted, { bottom: 2, right: 2 });

    // Help text
    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab: cycle focus | Space: toggle | Enter: start | Esc: cancel{/gray-fg}',
      tags: true,
    });

    // Focus handling
    const focusableElements = [
      schemaList, computeList, dataList, configList, filesList,
      conflictList,
      schemaOnlyBtn, dataOnlyBtn, allBtn, noneBtn,
      startBtn, cancelBtn,
    ];
    let focusIndex = 0;

    const tabHandler = () => {
      focusIndex = (focusIndex + 1) % focusableElements.length;
      focusableElements[focusIndex].focus();
      screen.render();
    };

    const shiftTabHandler = () => {
      focusIndex = (focusIndex - 1 + focusableElements.length) % focusableElements.length;
      focusableElements[focusIndex].focus();
      screen.render();
    };

    const escapeHandler = () => {
      cleanup();
      resolve({ cancelled: true });
    };

    screen.key(['tab'], tabHandler);
    screen.key(['S-tab'], shiftTabHandler);
    screen.key(['escape'], escapeHandler);

    const cleanup = () => {
      screen.unkey('tab', tabHandler);
      screen.unkey('S-tab', shiftTabHandler);
      screen.unkey('escape', escapeHandler);
      while (screen.children.length > 0) {
        screen.children[0].destroy();
      }
      screen.render();
    };

    startBtn.on('press', () => {
      cleanup();
      resolve({
        cancelled: false,
        resources: selected as unknown as ResourceSelection,
        conflictResolution,
        preserveIds: true,
        preserveTimestamps,
      });
    });

    cancelBtn.on('press', () => {
      cleanup();
      resolve({ cancelled: true });
    });

    schemaList.focus();
    screen.render();
  });
}
