import blessed from 'blessed';
import { theme, buttonStyle } from '../theme.js';
import { loadConfig, saveConfig, addProfile, deleteProfile, Profile, Config } from '../../config/config.js';
import { testConnection } from '../../appwrite/client.js';

function createButton(
  parent: blessed.Widgets.Node,
  content: string,
  bgColor: string,
  position: { bottom?: number; top?: number; left?: number | string; right?: number | string }
): blessed.Widgets.ButtonElement {
  const btn = blessed.button({
    parent,
    content: ` ${content} `,
    ...position,
    shrink: true,
    padding: { left: 1, right: 1 },
    style: buttonStyle(bgColor),
    mouse: true,
    keys: true,
  });

  btn.on('focus', () => {
    btn.setContent(`[${content}]`);
    (btn.screen as blessed.Widgets.Screen).render();
  });

  btn.on('blur', () => {
    btn.setContent(` ${content} `);
    (btn.screen as blessed.Widgets.Screen).render();
  });

  return btn;
}

export interface MigrationOptions {
  databases: boolean;
  collections: boolean;
  attributes: boolean;
  indexes: boolean;
  documents: boolean;
  buckets: boolean;
  files: boolean;
}

export interface ConfigResult {
  cancelled: boolean;
  source?: Profile;
  destination?: Profile;
  migrationOptions?: MigrationOptions;
}

export async function showProfileManager(screen: blessed.Widgets.Screen): Promise<void> {
  return new Promise((resolve) => {
    let config = loadConfig();

    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const container = blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: '90%',
      height: '90%',
      label: ' Profile Manager ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    const profileList = blessed.list({
      parent: container,
      label: ' Saved Profiles ',
      top: 1,
      left: 1,
      width: '45%',
      height: '70%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: config.profiles.map(p => `  ${p.name} (${p.version === 'old' ? 'v17' : 'v21+'})`),
    });

    // Profile details
    const detailsBox = blessed.box({
      parent: container,
      label: ' Profile Details ',
      top: 1,
      right: 1,
      width: '50%',
      height: '70%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
      },
      content: '{gray-fg}Select a profile to view details{/gray-fg}',
      tags: true,
    });

    // Buttons with visual focus indicators
    const addBtn = createButton(container, 'Add New', theme.success, { bottom: 2, left: 2 });
    const editBtn = createButton(container, 'Edit', theme.primary, { bottom: 2, left: 16 });
    const deleteBtn = createButton(container, 'Delete', theme.error, { bottom: 2, left: 27 });
    const testBtn = createButton(container, 'Test Connection', theme.warning, { bottom: 2, left: 40 });
    const backBtn = createButton(container, 'Back', theme.muted, { bottom: 2, right: 2 });

    // Track focusable elements for Tab navigation
    const focusableElements = [profileList, addBtn, editBtn, deleteBtn, testBtn, backBtn];
    let focusIndex = 0;

    // Help
    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab: cycle focus | Enter: activate | j/k or arrows: navigate list | Esc: back{/gray-fg}',
      tags: true,
    });

    // Tab key handlers - store references for cleanup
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
      resolve();
    };

    screen.key(['tab'], tabHandler);
    screen.key(['S-tab'], shiftTabHandler);
    screen.key(['escape'], escapeHandler);

    let selectedProfile: Profile | null = null;
    let selectedIndex = -1;

    const updateDetails = (index: number) => {
      selectedIndex = index;
      if (index >= 0 && index < config.profiles.length) {
        selectedProfile = config.profiles[index];
        detailsBox.setContent(
          `{bold}Name:{/bold} ${selectedProfile.name}\n\n` +
          `{bold}Endpoint:{/bold}\n${selectedProfile.endpoint}\n\n` +
          `{bold}Project ID:{/bold}\n${selectedProfile.projectId}\n\n` +
          `{bold}SDK Version:{/bold} ${selectedProfile.version === 'old' ? 'v17.2.0 (old)' : 'v21+ (new)'}\n\n` +
          `{bold}API Key:{/bold} ${selectedProfile.apiKey.substring(0, 20)}...`
        );
      } else {
        selectedProfile = null;
        detailsBox.setContent('{gray-fg}No profile selected{/gray-fg}');
      }
      screen.render();
    };

    profileList.on('select item', (_, index) => updateDetails(index));

    const cleanup = () => {
      // Remove key handlers before destroying elements
      screen.unkey('tab', tabHandler);
      screen.unkey('S-tab', shiftTabHandler);
      screen.unkey('escape', escapeHandler);
      // Destroy all children
      while (screen.children.length > 0) {
        screen.children[0].destroy();
      }
      screen.render();
    };

    const refreshList = () => {
      config = loadConfig();
      profileList.clearItems();
      config.profiles.forEach(p => {
        profileList.addItem(`  ${p.name} (${p.version === 'old' ? 'v17' : 'v21+'})`);
      });
      if (config.profiles.length > 0) {
        profileList.select(0);
        updateDetails(0);
      } else {
        selectedProfile = null;
        selectedIndex = -1;
        detailsBox.setContent('{gray-fg}No profiles configured{/gray-fg}');
      }
      screen.render();
    };

    addBtn.on('press', async () => {
      cleanup();
      const profile = await showAddProfileForm(screen);
      if (profile) {
        addProfile(profile);
      }
      // Re-show this screen
      showProfileManager(screen).then(resolve);
    });

    editBtn.on('press', async () => {
      if (selectedProfile) {
        cleanup();
        const updatedProfile = await showEditProfileForm(screen, selectedProfile);
        if (updatedProfile) {
          // Delete old profile and add updated one
          deleteProfile(selectedProfile.name);
          addProfile(updatedProfile);
        }
        // Re-show this screen
        showProfileManager(screen).then(resolve);
      }
    });

    deleteBtn.on('press', () => {
      if (selectedProfile) {
        deleteProfile(selectedProfile.name);
        const index = config.profiles.findIndex(p => p.name === selectedProfile!.name);
        if (index >= 0) {
          config.profiles.splice(index, 1);
          profileList.removeItem(index);
        }
        selectedProfile = null;
        selectedIndex = -1;
        detailsBox.setContent('{gray-fg}No profile selected{/gray-fg}');
        if (config.profiles.length > 0) {
          profileList.select(0);
          updateDetails(0);
        }
        screen.render();
      }
    });

    testBtn.on('press', async () => {
      if (selectedProfile) {
        detailsBox.setContent('{yellow-fg}Testing connection...{/yellow-fg}');
        screen.render();

        const result = await testConnection(selectedProfile);

        if (result.success) {
          detailsBox.setContent('{green-fg}Connection successful!{/green-fg}\n\nPress any key to continue.');
        } else {
          detailsBox.setContent(`{red-fg}Connection failed:{/red-fg}\n\n${result.error}`);
        }
        screen.render();
      }
    });

    backBtn.on('press', () => {
      cleanup();
      resolve();
    });

    profileList.focus();
    if (config.profiles.length > 0) updateDetails(0);
    screen.render();
  });
}

async function showAddProfileForm(screen: blessed.Widgets.Screen, existingProfile?: Profile): Promise<Profile | null> {
  return new Promise((resolve) => {
    const isEdit = !!existingProfile;
    const formBox = blessed.box({
      parent: screen,
      top: 'center',
      left: 'center',
      width: 70,
      height: 22,
      label: isEdit ? ' Edit Profile ' : ' Add New Profile ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.title, bold: true } as any,
        bg: 'black',
      },
    });

    const fields: { label: string; name: string; y: number }[] = [
      { label: 'Profile Name', name: 'name', y: 1 },
      { label: 'Endpoint URL', name: 'endpoint', y: 4 },
      { label: 'Project ID', name: 'projectId', y: 7 },
      { label: 'API Key', name: 'apiKey', y: 10 },
    ];

    const inputs: Record<string, blessed.Widgets.TextboxElement> = {};

    fields.forEach(field => {
      blessed.text({
        parent: formBox,
        content: field.label + ':',
        top: field.y,
        left: 2,
        style: { fg: theme.label },
      });

      inputs[field.name] = blessed.textbox({
        parent: formBox,
        top: field.y + 1,
        left: 2,
        width: '90%',
        height: 1,
        inputOnFocus: true,
        style: {
          fg: theme.highlight,
          bg: 'black',
          focus: { bg: theme.primary, fg: 'black' },
        },
      });
    });

    // Pre-fill values if editing
    if (existingProfile) {
      inputs.name.setValue(existingProfile.name);
      inputs.endpoint.setValue(existingProfile.endpoint);
      inputs.projectId.setValue(existingProfile.projectId);
      inputs.apiKey.setValue(existingProfile.apiKey);
    }

    // Version selection using a list (more reliable focus than radiobuttons)
    blessed.text({
      parent: formBox,
      content: 'SDK Version (use arrows/j/k, Enter to select):',
      top: 13,
      left: 2,
      style: { fg: theme.label },
    });

    let selectedVersion: 'old' | 'new' = existingProfile?.version || 'new';

    const versionList = blessed.list({
      parent: formBox,
      top: 14,
      left: 2,
      width: '90%',
      height: 4,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
        focus: { border: { fg: theme.highlight } },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: [
        '  v17.2.0 (Source/Old)',
        '  v21+ (Destination/New)',
      ],
    });

    // Select the correct initial item
    versionList.select(selectedVersion === 'old' ? 0 : 1);

    // Update selectedVersion when user selects an item
    versionList.on('select item', (_, index) => {
      selectedVersion = index === 0 ? 'old' : 'new';
    });

    const saveBtn = createButton(formBox, 'Save', theme.success, { bottom: 1, left: 2 });
    const cancelBtn = createButton(formBox, 'Cancel', theme.muted, { bottom: 1, left: 14 });

    // Help text
    blessed.text({
      parent: formBox,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab/Enter: next field | Arrows: select version | Esc: cancel{/gray-fg}',
      tags: true,
    });

    // Tab navigation through form fields - use container-scoped handlers
    const formElements = [inputs.name, inputs.endpoint, inputs.projectId, inputs.apiKey, versionList, saveBtn, cancelBtn];
    let formFocusIndex = 0;

    const tabHandler = () => {
      if (!formBox.parent) return; // Form already destroyed
      formFocusIndex = (formFocusIndex + 1) % formElements.length;
      formElements[formFocusIndex].focus();
      screen.render();
    };

    const shiftTabHandler = () => {
      if (!formBox.parent) return; // Form already destroyed
      formFocusIndex = (formFocusIndex - 1 + formElements.length) % formElements.length;
      formElements[formFocusIndex].focus();
      screen.render();
    };

    const escapeHandler = () => {
      cleanup();
      resolve(null);
    };

    screen.key(['tab'], tabHandler);
    screen.key(['S-tab'], shiftTabHandler);
    screen.key(['escape'], escapeHandler);

    const cleanup = () => {
      // Remove key handlers before destroying
      screen.unkey('tab', tabHandler);
      screen.unkey('S-tab', shiftTabHandler);
      screen.unkey('escape', escapeHandler);
      formBox.destroy();
      screen.render();
    };

    const doSave = () => {
      const profile: Profile = {
        name: inputs.name.getValue().trim(),
        endpoint: inputs.endpoint.getValue().trim(),
        projectId: inputs.projectId.getValue().trim(),
        apiKey: inputs.apiKey.getValue().trim(),
        version: selectedVersion,
      };

      if (profile.name && profile.endpoint && profile.projectId && profile.apiKey) {
        cleanup();
        resolve(profile);
      } else {
        // Show error - highlight empty fields
        if (!profile.name) inputs.name.focus();
        else if (!profile.endpoint) inputs.endpoint.focus();
        else if (!profile.projectId) inputs.projectId.focus();
        else if (!profile.apiKey) inputs.apiKey.focus();
        screen.render();
      }
    };

    saveBtn.on('press', doSave);

    cancelBtn.on('press', () => {
      cleanup();
      resolve(null);
    });

    // Add Tab/Shift-Tab handlers directly on textboxes (they capture keys in input mode)
    Object.values(inputs).forEach((input, idx) => {
      // Tab moves to next element
      input.key(['tab'], () => {
        input.cancel(); // Exit input mode
        formFocusIndex = idx + 1; // Next element after this textbox
        if (formFocusIndex >= formElements.length) formFocusIndex = 0;
        formElements[formFocusIndex].focus();
        screen.render();
      });

      // Shift-Tab moves to previous element
      input.key(['S-tab'], () => {
        input.cancel(); // Exit input mode
        formFocusIndex = idx - 1;
        if (formFocusIndex < 0) formFocusIndex = formElements.length - 1;
        formElements[formFocusIndex].focus();
        screen.render();
      });

      // Enter moves to next field (including radio buttons)
      input.key(['enter'], () => {
        input.cancel(); // Exit input mode
        formFocusIndex = idx + 1;
        if (formFocusIndex >= formElements.length) formFocusIndex = 0;
        formElements[formFocusIndex].focus();
        screen.render();
      });
    });

    inputs.name.focus();
    screen.render();
  });
}

async function showEditProfileForm(screen: blessed.Widgets.Screen, profile: Profile): Promise<Profile | null> {
  return showAddProfileForm(screen, profile);
}

export async function selectSourceAndDestination(screen: blessed.Widgets.Screen): Promise<ConfigResult> {
  return new Promise((resolve) => {
    const config = loadConfig();

    // Helper to clear screen
    const clearScreen = () => {
      while (screen.children.length > 0) {
        screen.children[0].destroy();
      }
    };

    if (config.profiles.length < 2) {
      // Need at least 2 profiles
      const msgBox = blessed.message({
        parent: screen,
        top: 'center',
        left: 'center',
        width: 50,
        height: 7,
        border: { type: 'line' },
        style: { border: { fg: theme.warning } },
      });
      msgBox.display('You need at least 2 profiles.\nPlease add profiles first.', 0, () => {
        clearScreen();
        resolve({ cancelled: true });
      });
      return;
    }

    clearScreen();

    const container = blessed.box({
      parent: screen,
      top: 2,
      left: 'center',
      width: '80%',
      height: '80%',
      label: ' Select Source and Destination ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    const sourceList = blessed.list({
      parent: container,
      label: ' Source (read from) ',
      top: 1,
      left: 1,
      width: '45%',
      height: '60%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: config.profiles.map(p => `  ${p.name} (${p.version === 'old' ? 'v17' : 'v21+'})`),
    });

    const destList = blessed.list({
      parent: container,
      label: ' Destination (write to) ',
      top: 1,
      right: 1,
      width: '45%',
      height: '60%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
        selected: { bg: theme.success, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: config.profiles.map(p => `  ${p.name} (${p.version === 'old' ? 'v17' : 'v21+'})`),
    });

    // Buttons with visual focus indicators
    const continueBtn = createButton(container, 'Continue', theme.success, { bottom: 2, left: 'center' });
    const cancelBtn = createButton(container, 'Cancel', theme.muted, { bottom: 2, right: 5 });

    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab: cycle focus | Enter: select from list or press button | Esc: cancel{/gray-fg}',
      tags: true,
    });

    let selectedSource: Profile | null = null;
    let selectedDest: Profile | null = null;

    if (config.profiles.length > 0) {
      selectedSource = config.profiles[0];
      sourceList.select(0);
    }
    if (config.profiles.length > 1) {
      selectedDest = config.profiles[1];
      destList.select(1);
    } else if (config.profiles.length > 0) {
      selectedDest = config.profiles[0];
      destList.select(0);
    }

    sourceList.on('select', (_, index) => {
      selectedSource = config.profiles[index];
    });

    destList.on('select', (_, index) => {
      selectedDest = config.profiles[index];
    });

    // Tab through focusable elements
    const focusableElements = [sourceList, destList, continueBtn, cancelBtn];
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
      // Remove key handlers before destroying
      screen.unkey('tab', tabHandler);
      screen.unkey('S-tab', shiftTabHandler);
      screen.unkey('escape', escapeHandler);
      clearScreen();
      screen.render();
    };

    const doContinue = () => {
      if (selectedSource && selectedDest) {
        cleanup();
        resolve({ cancelled: false, source: selectedSource, destination: selectedDest });
      }
    };

    continueBtn.on('press', doContinue);

    cancelBtn.on('press', () => {
      cleanup();
      resolve({ cancelled: true });
    });

    sourceList.focus();
    screen.render();
  });
}

export async function showMigrationOptions(screen: blessed.Widgets.Screen): Promise<MigrationOptions | null> {
  return new Promise((resolve) => {
    // Clear all existing children first
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const container = blessed.box({
      parent: screen,
      top: 2,
      left: 'center',
      width: '70%',
      height: '80%',
      label: ' Migration Options ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    blessed.text({
      parent: container,
      top: 1,
      left: 2,
      content: 'Select what to migrate (use Space to toggle, Enter to confirm):',
      style: { fg: theme.label },
    });

    // Options with their descriptions
    const optionDefs = [
      { key: 'databases', label: 'Databases', desc: 'Create database schemas' },
      { key: 'collections', label: 'Collections', desc: 'Create collection schemas' },
      { key: 'attributes', label: 'Attributes', desc: 'Create attribute definitions' },
      { key: 'indexes', label: 'Indexes', desc: 'Create index definitions' },
      { key: 'documents', label: 'Documents', desc: 'Migrate document data' },
      { key: 'buckets', label: 'Buckets', desc: 'Create bucket schemas' },
      { key: 'files', label: 'Files', desc: 'Migrate file data' },
    ];

    // Track selected state for each option
    const selected: Record<string, boolean> = {
      databases: true,
      collections: true,
      attributes: true,
      indexes: true,
      documents: true,
      buckets: true,
      files: true,
    };

    // Create list for options
    const optionsList = blessed.list({
      parent: container,
      top: 3,
      left: 2,
      width: '95%',
      height: optionDefs.length + 2,
      style: {
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: optionDefs.map(opt => formatOptionItem(opt.label, opt.desc, selected[opt.key])),
      tags: true,
    });

    function formatOptionItem(label: string, desc: string, isSelected: boolean): string {
      const checkbox = isSelected ? '{green-fg}[x]{/green-fg}' : '[ ]';
      return `${checkbox} ${label.padEnd(15)} {gray-fg}${desc}{/gray-fg}`;
    }

    function updateListItem(index: number) {
      const opt = optionDefs[index];
      const formatted = formatOptionItem(opt.label, opt.desc, selected[opt.key]);
      (optionsList as any).setItem(index, formatted);
      screen.render();
    }

    // Preset buttons
    const presetBox = blessed.box({
      parent: container,
      top: optionDefs.length + 6,
      left: 2,
      width: '95%',
      height: 5,
      label: ' Presets ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
        label: { fg: theme.muted } as any,
      },
    });

    const schemaOnlyBtn = createButton(presetBox, 'Schema Only', theme.primary, { top: 1, left: 2 });
    const dataOnlyBtn = createButton(presetBox, 'Data Only', theme.warning, { top: 1, left: 20 });
    const allBtn = createButton(presetBox, 'All', theme.success, { top: 1, left: 36 });
    const noneBtn = createButton(presetBox, 'None', theme.muted, { top: 1, left: 47 });

    const continueBtn = createButton(container, 'Continue', theme.success, { bottom: 2, left: 'center' });
    const cancelBtn = createButton(container, 'Cancel', theme.muted, { bottom: 2, right: 5 });

    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Space: toggle | Tab: cycle focus | Enter: continue | Esc: cancel{/gray-fg}',
      tags: true,
    });

    // Focus handling
    const focusableElements = [optionsList, schemaOnlyBtn, dataOnlyBtn, allBtn, noneBtn, continueBtn, cancelBtn];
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
      resolve(null);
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

    // Toggle selection on space
    optionsList.key(['space'], () => {
      const idx = (optionsList as any).selected as number;
      const opt = optionDefs[idx];
      selected[opt.key] = !selected[opt.key];
      updateListItem(idx);
    });

    // Preset handlers
    const applyPreset = (preset: Record<string, boolean>) => {
      Object.assign(selected, preset);
      optionDefs.forEach((_, idx) => updateListItem(idx));
    };

    schemaOnlyBtn.on('press', () => {
      applyPreset({
        databases: true,
        collections: true,
        attributes: true,
        indexes: true,
        documents: false,
        buckets: true,
        files: false,
      });
    });

    dataOnlyBtn.on('press', () => {
      applyPreset({
        databases: false,
        collections: false,
        attributes: false,
        indexes: false,
        documents: true,
        buckets: false,
        files: true,
      });
    });

    allBtn.on('press', () => {
      applyPreset({
        databases: true,
        collections: true,
        attributes: true,
        indexes: true,
        documents: true,
        buckets: true,
        files: true,
      });
    });

    noneBtn.on('press', () => {
      applyPreset({
        databases: false,
        collections: false,
        attributes: false,
        indexes: false,
        documents: false,
        buckets: false,
        files: false,
      });
    });

    const doContinue = () => {
      cleanup();
      resolve({
        databases: selected.databases,
        collections: selected.collections,
        attributes: selected.attributes,
        indexes: selected.indexes,
        documents: selected.documents,
        buckets: selected.buckets,
        files: selected.files,
      });
    };

    continueBtn.on('press', doContinue);

    cancelBtn.on('press', () => {
      cleanup();
      resolve(null);
    });

    optionsList.focus();
    screen.render();
  });
}
