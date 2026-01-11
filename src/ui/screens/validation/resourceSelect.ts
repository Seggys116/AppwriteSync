/**
 * Validation Resource Selection Screen
 *
 * Allows the user to select which resources to validate.
 * Comprehensive coverage of all transferable resources + integrity checks.
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { ValidationResourceSelection } from '../../../validation/types.js';

export interface ValidationResourceSelectResult {
  cancelled: boolean;
  resources?: ValidationResourceSelection;
}

interface ResourceOption {
  key: keyof ValidationResourceSelection;
  label: string;
  desc: string;
  category: 'auth' | 'teams' | 'content' | 'config' | 'compute' | 'vcs' | 'messaging' | 'integrity';
}

const resourceOptions: ResourceOption[] = [
  // Authentication & User Management
  { key: 'users', label: 'Users', desc: 'User accounts', category: 'auth' },
  { key: 'sessions', label: 'Sessions', desc: 'Active sessions', category: 'auth' },
  { key: 'authenticators', label: 'Authenticators', desc: 'TOTP/MFA data', category: 'auth' },
  { key: 'identities', label: 'Identities', desc: 'OAuth identities', category: 'auth' },
  { key: 'tokens', label: 'Tokens', desc: 'Auth/reset tokens', category: 'auth' },
  { key: 'targets', label: 'Targets', desc: 'Messaging targets', category: 'auth' },
  { key: 'challenges', label: 'Challenges', desc: 'MFA challenges', category: 'auth' },

  // Teams
  { key: 'teams', label: 'Teams', desc: 'Team definitions', category: 'teams' },
  { key: 'memberships', label: 'Memberships', desc: 'Team memberships', category: 'teams' },

  // Content
  { key: 'documents', label: 'Documents', desc: 'All documents', category: 'content' },
  { key: 'fileMetadata', label: 'File Metadata', desc: 'File records', category: 'content' },

  // Project Configuration
  { key: 'projectSettings', label: 'Project Settings', desc: 'OAuth/SMTP/Auth', category: 'config' },
  { key: 'platforms', label: 'Platforms', desc: 'iOS/Android/Web', category: 'config' },
  { key: 'keys', label: 'API Keys', desc: 'API keys', category: 'config' },
  { key: 'devKeys', label: 'Dev Keys', desc: 'Dev API keys', category: 'config' },
  { key: 'webhooks', label: 'Webhooks', desc: 'Project webhooks', category: 'config' },
  { key: 'rules', label: 'Rules', desc: 'Domain routing', category: 'config' },

  // Compute Resources
  { key: 'functions', label: 'Functions', desc: 'Function defs', category: 'compute' },
  { key: 'sites', label: 'Sites', desc: 'Site definitions', category: 'compute' },
  { key: 'variables', label: 'Variables', desc: 'Env variables', category: 'compute' },
  { key: 'schedules', label: 'Schedules', desc: 'Cron schedules', category: 'compute' },
  { key: 'stats', label: 'Stats', desc: 'Usage stats', category: 'compute' },

  // VCS Integration
  { key: 'installations', label: 'Installations', desc: 'VCS providers', category: 'vcs' },
  { key: 'repositories', label: 'Repositories', desc: 'Git repos', category: 'vcs' },

  // Messaging
  { key: 'messagingProviders', label: 'Msg Providers', desc: 'SMS/Email/Push', category: 'messaging' },

  // Integrity Checks
  { key: 'crossReferences', label: 'Cross-References', desc: 'Foreign key integrity', category: 'integrity' },
  { key: 'encryptionCheck', label: 'Encryption Check', desc: 'Encrypted field validation', category: 'integrity' },
];

const categoryLabels: Record<string, string> = {
  auth: 'Authentication',
  teams: 'Teams',
  content: 'Content',
  config: 'Configuration',
  compute: 'Compute',
  vcs: 'VCS',
  messaging: 'Messaging',
  integrity: 'Integrity',
};

const categoryColors: Record<string, string> = {
  auth: theme.warning,
  teams: theme.primary,
  content: theme.success,
  config: 'magenta',
  compute: 'blue',
  vcs: theme.muted,
  messaging: theme.label,
  integrity: theme.error,
};

/**
 * Show validation resource selection screen
 */
export async function showValidationResourceSelect(
  screen: blessed.Widgets.Screen,
  projectName: string
): Promise<ValidationResourceSelectResult> {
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
      label: ` Validate Resources for "${projectName}" `,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Selected state - all data resources on by default, integrity checks off
    const selected: Record<string, boolean> = {};
    resourceOptions.forEach(opt => {
      // Enable all except integrity checks by default
      selected[opt.key] = opt.category !== 'integrity';
    });

    // Info box
    blessed.box({
      parent: container,
      top: 1,
      left: 1,
      width: '98%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
      },
      content: `{cyan-fg}Comprehensive Validation Mode{/cyan-fg}\n` +
        `Compares ALL transferable resources between source and destination.\n` +
        `Includes project settings, compute resources, VCS, messaging, and integrity checks.\n` +
        `Metadata fields ($createdAt, $updatedAt, $permissions) are ignored.`,
      tags: true,
    });

    // Resource list - scrollable to fit all 27 resources
    const resourceBox = blessed.box({
      parent: container,
      label: ' Resources to Validate (Space to toggle) ',
      top: 7,
      left: 1,
      width: '60%',
      height: '70%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success, bold: true } as any,
      },
    });

    // Group items by category with headers
    const listItems: { text: string; isHeader: boolean; optIndex: number }[] = [];
    let currentCategory = '';

    resourceOptions.forEach((opt, idx) => {
      if (opt.category !== currentCategory) {
        currentCategory = opt.category;
        const catColor = categoryColors[opt.category] || theme.muted;
        listItems.push({
          text: `{${catColor}-fg}--- ${categoryLabels[opt.category] || opt.category} ---{/${catColor}-fg}`,
          isHeader: true,
          optIndex: -1,
        });
      }
      listItems.push({
        text: '', // Will be set by formatItem
        isHeader: false,
        optIndex: idx,
      });
    });

    // Helper to format option items
    const formatItem = (opt: ResourceOption) => {
      const checkbox = selected[opt.key] ? '{green-fg}[x]{/green-fg}' : '[ ]';
      const catColor = categoryColors[opt.category] || theme.muted;
      return `  ${checkbox} ${opt.label.padEnd(16)} {gray-fg}${opt.desc}{/gray-fg}`;
    };

    // Build initial list content
    const buildListContent = () => {
      return listItems.map(item => {
        if (item.isHeader) {
          return item.text;
        }
        return formatItem(resourceOptions[item.optIndex]);
      });
    };

    const resourceList = blessed.list({
      parent: resourceBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      scrollable: true,
      scrollbar: {
        ch: ' ',
        style: { bg: theme.primary },
        track: { bg: theme.border },
      },
      style: {
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: buildListContent(),
      tags: true,
    });

    // Update list when toggled
    const refreshList = () => {
      const content = buildListContent();
      (resourceList as any).setItems(content);
      screen.render();
    };

    // Toggle handler - skip headers
    resourceList.key(['space'], () => {
      const idx = (resourceList as any).selected as number;
      const item = listItems[idx];
      if (!item.isHeader && item.optIndex >= 0) {
        const opt = resourceOptions[item.optIndex];
        selected[opt.key] = !selected[opt.key];
        refreshList();
        (resourceList as any).select(idx);
      }
    });

    // Preset buttons area
    const presetBox = blessed.box({
      parent: container,
      label: ' Presets ',
      top: 7,
      right: 1,
      width: '36%',
      height: 14,
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
        label: { fg: theme.muted } as any,
      },
    });

    // Row 1: All / None
    const allBtn = createButton(presetBox, 'All', theme.success, { top: 1, left: 2 });
    const noneBtn = createButton(presetBox, 'None', theme.muted, { top: 1, left: 9 });

    // Row 2: Auth / Teams
    const authBtn = createButton(presetBox, 'Auth', theme.warning, { top: 3, left: 2 });
    const teamsBtn = createButton(presetBox, 'Teams', theme.primary, { top: 3, left: 11 });

    // Row 3: Content / Config
    const contentBtn = createButton(presetBox, 'Content', theme.success, { top: 5, left: 2 });
    const configBtn = createButton(presetBox, 'Config', 'magenta', { top: 5, left: 13 });

    // Row 4: Compute / VCS
    const computeBtn = createButton(presetBox, 'Compute', 'blue', { top: 7, left: 2 });
    const vcsBtn = createButton(presetBox, 'VCS', theme.muted, { top: 7, left: 14 });

    // Row 5: Integrity
    const integrityBtn = createButton(presetBox, 'Integrity', theme.error, { top: 9, left: 2 });

    // Preset handlers
    allBtn.on('press', () => {
      resourceOptions.forEach(opt => { selected[opt.key] = true; });
      refreshList();
    });

    noneBtn.on('press', () => {
      resourceOptions.forEach(opt => { selected[opt.key] = false; });
      refreshList();
    });

    const selectCategory = (category: string) => {
      resourceOptions.forEach(opt => {
        selected[opt.key] = opt.category === category;
      });
      refreshList();
    };

    authBtn.on('press', () => selectCategory('auth'));
    teamsBtn.on('press', () => selectCategory('teams'));
    contentBtn.on('press', () => selectCategory('content'));
    configBtn.on('press', () => selectCategory('config'));
    computeBtn.on('press', () => selectCategory('compute'));
    vcsBtn.on('press', () => selectCategory('vcs'));
    integrityBtn.on('press', () => selectCategory('integrity'));

    // Legend box
    blessed.box({
      parent: container,
      label: ' Categories ',
      top: 22,
      right: 1,
      width: '36%',
      height: 8,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.border } as any,
      },
      content:
        `{${theme.warning}-fg}Auth{/}: Users, sessions, MFA\n` +
        `{${theme.primary}-fg}Teams{/}: Teams, memberships\n` +
        `{${theme.success}-fg}Content{/}: Documents, files\n` +
        `{magenta-fg}Config{/}: Settings, keys, webhooks\n` +
        `{blue-fg}Compute{/}: Functions, sites, vars\n` +
        `{${theme.error}-fg}Integrity{/}: Cross-ref, encryption`,
      tags: true,
    });

    // Action buttons
    const startBtn = createButton(container, 'Start Validation', theme.success, { bottom: 2, left: 2 });
    const cancelBtn = createButton(container, 'Cancel', theme.muted, { bottom: 2, right: 2 });

    // Help text
    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab: cycle focus | Space: toggle | Up/Down: navigate | Enter: start | Esc: cancel{/gray-fg}',
      tags: true,
    });

    // Focus handling
    const focusableElements = [
      resourceList,
      allBtn, noneBtn,
      authBtn, teamsBtn,
      contentBtn, configBtn,
      computeBtn, vcsBtn,
      integrityBtn,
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
      // Check at least one resource selected
      const hasSelection = Object.values(selected).some(v => v);
      if (!hasSelection) {
        return; // Don't proceed if nothing selected
      }

      cleanup();

      // Build the full selection object with proper defaults
      const resources: ValidationResourceSelection = {
        // Auth
        users: selected['users'] ?? false,
        sessions: selected['sessions'] ?? false,
        authenticators: selected['authenticators'] ?? false,
        identities: selected['identities'] ?? false,
        tokens: selected['tokens'] ?? false,
        targets: selected['targets'] ?? false,
        challenges: selected['challenges'] ?? false,

        // Teams
        teams: selected['teams'] ?? false,
        memberships: selected['memberships'] ?? false,

        // Content
        documents: selected['documents'] ?? false,
        fileMetadata: selected['fileMetadata'] ?? false,

        // Config
        projectSettings: selected['projectSettings'] ?? false,
        platforms: selected['platforms'] ?? false,
        keys: selected['keys'] ?? false,
        devKeys: selected['devKeys'] ?? false,
        webhooks: selected['webhooks'] ?? false,
        rules: selected['rules'] ?? false,

        // Compute
        functions: selected['functions'] ?? false,
        sites: selected['sites'] ?? false,
        variables: selected['variables'] ?? false,
        schedules: selected['schedules'] ?? false,
        stats: selected['stats'] ?? false,

        // VCS
        installations: selected['installations'] ?? false,
        repositories: selected['repositories'] ?? false,

        // Messaging
        messagingProviders: selected['messagingProviders'] ?? false,

        // Integrity
        crossReferences: selected['crossReferences'] ?? false,
        encryptionCheck: selected['encryptionCheck'] ?? false,
      };

      resolve({
        cancelled: false,
        resources,
      });
    });

    cancelBtn.on('press', () => {
      cleanup();
      resolve({ cancelled: true });
    });

    resourceList.focus();
    screen.render();
  });
}
