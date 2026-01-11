/**
 * Schema Editor Screen
 *
 * Allows users to modify attribute definitions before transfer.
 * Supports:
 * - Toggle encryption on/off for string attributes
 * - Change attribute types (with data transformation warnings)
 * - Modify string sizes, numeric min/max, enum elements
 * - Toggle required/array flags
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { DiscoveredSchema, DiscoveredAttribute, DiscoveredCollection, DiscoveredDatabase } from '../../../transfer/api/discovery.js';
import type {
  AttributeModification,
  AttributeModificationMap,
  SchemaEditorResult,
  AttributeProperties,
} from '../../../transfer/attributeModifications.js';
import {
  makeModificationKey,
  isModified,
  getModificationSummary,
  validateModification,
} from '../../../transfer/attributeModifications.js';
import {
  isTypeConversionSupported,
  getTypeConversionWarnings,
} from '../../../transfer/db/typeTransformers.js';

// Supported attribute types for modification
const MODIFIABLE_TYPES = [
  'string',
  'integer',
  'float',
  'boolean',
  'datetime',
  'email',
  'ip',
  'url',
  'enum',
];

/**
 * Show schema editor screen
 */
export async function showSchemaEditor(
  screen: blessed.Widgets.Screen,
  schema: DiscoveredSchema,
  projectName: string
): Promise<SchemaEditorResult> {
  return new Promise((resolve) => {
    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    // State tracking
    const modifications: AttributeModificationMap = new Map();
    let selectedDbIndex = 0;
    let selectedCollIndex = 0;
    let selectedAttrIndex = 0;

    // Current selections
    let currentDb: DiscoveredDatabase | null = schema.databases[0] || null;
    let currentCollections: DiscoveredCollection[] = [];
    let currentColl: DiscoveredCollection | null = null;
    let currentAttributes: DiscoveredAttribute[] = [];
    let currentAttr: DiscoveredAttribute | null = null;

    // Initialize collections for first database
    if (currentDb) {
      currentCollections = schema.collections.get(currentDb.$id) || [];
      if (currentCollections.length > 0) {
        currentColl = currentCollections[0];
        currentAttributes = schema.attributes.get(`${currentDb.$id}:${currentColl.$id}`) || [];
        if (currentAttributes.length > 0) {
          currentAttr = currentAttributes[0];
        }
      }
    }

    // Main container
    const container = blessed.box({
      parent: screen,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      label: ` Edit Attribute Schema for "${projectName}" `,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Databases panel
    const dbBox = blessed.box({
      parent: container,
      label: ' Databases ',
      top: 1,
      left: 1,
      width: 25,
      height: 12,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary, bold: true } as any,
      },
      scrollable: true,
      keys: true,
      vi: true,
      mouse: true,
      tags: true,
    });

    const collBox = blessed.box({
      parent: container,
      label: ' Collections ',
      top: 1,
      left: 27,
      width: 30,
      height: 12,
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success, bold: true } as any,
      },
      scrollable: true,
      keys: true,
      vi: true,
      mouse: true,
      tags: true,
    });

    const attrBox = blessed.box({
      parent: container,
      label: ' Attributes ',
      top: 1,
      left: 58,
      width: 50,
      height: 12,
      border: { type: 'line' },
      style: {
        border: { fg: theme.warning },
        label: { fg: theme.warning, bold: true } as any,
      },
      scrollable: true,
      keys: true,
      vi: true,
      mouse: true,
      tags: true,
    });

    const editorBox = blessed.box({
      parent: container,
      label: ' Attribute Editor ',
      top: 14,
      left: 1,
      width: 70,
      height: 8,
      border: { type: 'line' },
      style: {
        border: { fg: 'magenta' },
        label: { fg: 'magenta', bold: true } as any,
      },
      tags: true,
    });

    const changesBox = blessed.box({
      parent: container,
      label: ' Changes Summary ',
      top: 14,
      left: 72,
      width: 36,
      height: 8,
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
        label: { fg: theme.muted, bold: true } as any,
      },
      scrollable: true,
      tags: true,
    });

    const continueBtn = createButton(container, 'Continue', theme.success, { bottom: 1, right: 16 });
    const cancelBtn = createButton(container, 'Cancel', theme.muted, { bottom: 1, right: 2 });
    const resetBtn = createButton(container, 'Reset All', theme.warning, { bottom: 1, left: 2 });

    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}j/k: navigate | Tab: cycle focus | e: encrypt | t: type | c: continue | Esc: cancel{/gray-fg}',
      tags: true,
    });

    /**
     * Get or create modification for current attribute
     */
    function getOrCreateModification(): AttributeModification | null {
      if (!currentDb || !currentColl || !currentAttr) return null;

      const key = makeModificationKey(currentDb.$id, currentColl.$id, currentAttr.key);
      let mod = modifications.get(key);

      if (!mod) {
        // Create new modification from current attribute
        const original: AttributeProperties = {
          type: currentAttr.type,
          size: currentAttr.size,
          required: currentAttr.required,
          array: currentAttr.array,
          encrypt: currentAttr.encrypt,
          min: currentAttr.min,
          max: currentAttr.max,
          elements: currentAttr.elements ? [...currentAttr.elements] : undefined,
          default: currentAttr.default,
        };

        mod = {
          databaseId: currentDb.$id,
          collectionId: currentColl.$id,
          attributeKey: currentAttr.key,
          original,
          modified: { ...original, elements: original.elements ? [...original.elements] : undefined },
        };
        modifications.set(key, mod);
      }

      return mod;
    }

    /**
     * Render databases list
     */
    function renderDatabases() {
      const lines: string[] = [];
      schema.databases.forEach((db, i) => {
        const prefix = i === selectedDbIndex ? '{inverse}' : '';
        const suffix = i === selectedDbIndex ? '{/inverse}' : '';
        lines.push(`${prefix} ${db.name} ${suffix}`);
      });
      dbBox.setContent(lines.join('\n') || '{gray-fg}No databases{/gray-fg}');
    }

    /**
     * Render collections list
     */
    function renderCollections() {
      if (!currentDb) {
        collBox.setContent('{gray-fg}Select a database{/gray-fg}');
        return;
      }

      const lines: string[] = [];
      currentCollections.forEach((coll, i) => {
        // Count modifications for this collection
        let modCount = 0;
        const collKey = `${currentDb!.$id}:${coll.$id}`;
        const attrs = schema.attributes.get(collKey) || [];
        for (const attr of attrs) {
          const key = makeModificationKey(currentDb!.$id, coll.$id, attr.key);
          const mod = modifications.get(key);
          if (mod && isModified(mod)) modCount++;
        }

        const prefix = i === selectedCollIndex ? '{inverse}' : '';
        const suffix = i === selectedCollIndex ? '{/inverse}' : '';
        const modLabel = modCount > 0 ? ` {yellow-fg}(${modCount}){/yellow-fg}` : '';
        lines.push(`${prefix} ${coll.name}${modLabel} ${suffix}`);
      });
      collBox.setContent(lines.join('\n') || '{gray-fg}No collections{/gray-fg}');
    }

    /**
     * Render attributes list
     */
    function renderAttributes() {
      if (!currentDb || !currentColl) {
        attrBox.setContent('{gray-fg}Select a collection{/gray-fg}');
        return;
      }

      const lines: string[] = [];
      currentAttributes.forEach((attr, i) => {
        const key = makeModificationKey(currentDb!.$id, currentColl!.$id, attr.key);
        const mod = modifications.get(key);
        const hasChanges = mod && isModified(mod);

        // Get effective type/encrypt
        const effectiveType = mod ? mod.modified.type : attr.type;
        const effectiveEncrypt = mod ? mod.modified.encrypt : attr.encrypt;

        const prefix = i === selectedAttrIndex ? '{inverse}' : '';
        const suffix = i === selectedAttrIndex ? '{/inverse}' : '';
        const modMarker = hasChanges ? '{yellow-fg}[M]{/yellow-fg} ' : '    ';
        const encryptLabel = effectiveEncrypt ? ' {cyan-fg}enc{/cyan-fg}' : '';
        const typeLabel = effectiveType.padEnd(10);

        lines.push(`${prefix}${modMarker}${attr.key.padEnd(16)} ${typeLabel}${encryptLabel}${suffix}`);
      });
      attrBox.setContent(lines.join('\n') || '{gray-fg}No attributes{/gray-fg}');
    }

    /**
     * Render editor panel
     */
    function renderEditor() {
      if (!currentAttr) {
        editorBox.setContent('{gray-fg}Select an attribute to edit{/gray-fg}');
        return;
      }

      if (currentAttr.type === 'relationship') {
        editorBox.setContent('{gray-fg}Relationship attributes cannot be modified{/gray-fg}');
        return;
      }

      const mod = getOrCreateModification();
      if (!mod) return;

      const lines: string[] = [];
      lines.push(`{bold}${currentAttr.key}{/bold}  (original: ${mod.original.type})`);
      lines.push('');

      // Type
      const typeChanged = mod.original.type !== mod.modified.type;
      const typeColor = typeChanged ? 'yellow' : 'white';
      lines.push(`Type: {${typeColor}-fg}${mod.modified.type}{/${typeColor}-fg}  [t to change]`);

      // Encryption (only for strings)
      if (mod.modified.type === 'string') {
        const encChanged = mod.original.encrypt !== mod.modified.encrypt;
        const encColor = encChanged ? 'yellow' : 'white';
        const encValue = mod.modified.encrypt ? 'YES' : 'NO';
        lines.push(`Encrypted: {${encColor}-fg}${encValue}{/${encColor}-fg}  [e to toggle]`);
      }

      // Size (only for strings)
      if (mod.modified.type === 'string') {
        lines.push(`Size: ${mod.modified.size || 256}  [s to change]`);
      }

      // Warnings
      if (typeChanged) {
        const warnings = getTypeConversionWarnings(mod.original.type, mod.modified.type);
        if (warnings.length > 0) {
          lines.push('');
          lines.push(`{yellow-fg}Warning: ${warnings[0]}{/yellow-fg}`);
        }
      }

      editorBox.setContent(lines.join('\n'));
    }

    /**
     * Render changes summary
     */
    function renderChanges() {
      const lines: string[] = [];
      let count = 0;

      for (const [, mod] of modifications) {
        if (isModified(mod)) {
          count++;
          const summary = getModificationSummary(mod);
          lines.push(`{yellow-fg}${mod.attributeKey}{/yellow-fg}`);
          for (const s of summary) {
            lines.push(`  ${s}`);
          }
        }
      }

      if (count > 0) {
        changesBox.setLabel(` Changes (${count}) `);
        changesBox.setContent(lines.join('\n'));
      } else {
        changesBox.setLabel(' Changes Summary ');
        changesBox.setContent('{gray-fg}No changes{/gray-fg}');
      }
    }

    /**
     * Render all panels
     */
    function renderAll() {
      renderDatabases();
      renderCollections();
      renderAttributes();
      renderEditor();
      renderChanges();
      screen.render();
    }

    /**
     * Update collections for current database
     */
    function updateCollections() {
      if (!currentDb) {
        currentCollections = [];
        currentColl = null;
        currentAttributes = [];
        currentAttr = null;
        return;
      }

      currentCollections = schema.collections.get(currentDb.$id) || [];
      selectedCollIndex = Math.min(selectedCollIndex, Math.max(0, currentCollections.length - 1));
      currentColl = currentCollections[selectedCollIndex] || null;
      updateAttributes();
    }

    /**
     * Update attributes for current collection
     */
    function updateAttributes() {
      if (!currentDb || !currentColl) {
        currentAttributes = [];
        currentAttr = null;
        return;
      }

      const collKey = `${currentDb.$id}:${currentColl.$id}`;
      currentAttributes = schema.attributes.get(collKey) || [];
      selectedAttrIndex = Math.min(selectedAttrIndex, Math.max(0, currentAttributes.length - 1));
      currentAttr = currentAttributes[selectedAttrIndex] || null;
    }

    type FocusTarget = 'db' | 'coll' | 'attr' | 'reset' | 'continue' | 'cancel';
    const focusOrder: FocusTarget[] = ['db', 'coll', 'attr', 'reset', 'continue', 'cancel'];
    let focusedPanel: FocusTarget = 'db';

    function updateFocusBorders() {
      dbBox.style.border.fg = focusedPanel === 'db' ? theme.primary : theme.muted;
      collBox.style.border.fg = focusedPanel === 'coll' ? theme.success : theme.muted;
      attrBox.style.border.fg = focusedPanel === 'attr' ? theme.warning : theme.muted;
    }

    const keyHandler = (_ch: string, key: blessed.Widgets.Events.IKeyEventArg) => {
      if (key.name === 'tab' && !key.shift) {
        // Cycle focus forward
        const currentIdx = focusOrder.indexOf(focusedPanel);
        const nextIdx = (currentIdx + 1) % focusOrder.length;
        focusedPanel = focusOrder[nextIdx];
        updateFocusBorders();
        // Focus the appropriate element
        if (focusedPanel === 'reset') resetBtn.focus();
        else if (focusedPanel === 'continue') continueBtn.focus();
        else if (focusedPanel === 'cancel') cancelBtn.focus();
        else if (focusedPanel === 'db') dbBox.focus();
        else if (focusedPanel === 'coll') collBox.focus();
        else if (focusedPanel === 'attr') attrBox.focus();
        renderAll();
        return;
      }

      if (key.name === 'tab' && key.shift) {
        // Cycle focus backward
        const currentIdx = focusOrder.indexOf(focusedPanel);
        const prevIdx = (currentIdx - 1 + focusOrder.length) % focusOrder.length;
        focusedPanel = focusOrder[prevIdx];
        updateFocusBorders();
        // Focus the appropriate element
        if (focusedPanel === 'reset') resetBtn.focus();
        else if (focusedPanel === 'continue') continueBtn.focus();
        else if (focusedPanel === 'cancel') cancelBtn.focus();
        else if (focusedPanel === 'db') dbBox.focus();
        else if (focusedPanel === 'coll') collBox.focus();
        else if (focusedPanel === 'attr') attrBox.focus();
        renderAll();
        return;
      }

      // Enter key to activate focused button
      if (key.name === 'enter' || key.name === 'return') {
        if (focusedPanel === 'continue') {
          continueBtn.emit('press');
          return;
        } else if (focusedPanel === 'cancel') {
          cancelBtn.emit('press');
          return;
        } else if (focusedPanel === 'reset') {
          resetBtn.emit('press');
          return;
        }
      }

      if (key.name === 'escape') {
        cleanup();
        resolve({ cancelled: true });
        return;
      }

      // Navigation within current panel
      if (key.name === 'j' || key.name === 'down') {
        if (focusedPanel === 'db' && schema.databases.length > 0) {
          selectedDbIndex = Math.min(selectedDbIndex + 1, schema.databases.length - 1);
          currentDb = schema.databases[selectedDbIndex];
          selectedCollIndex = 0;
          selectedAttrIndex = 0;
          updateCollections();
        } else if (focusedPanel === 'coll' && currentCollections.length > 0) {
          selectedCollIndex = Math.min(selectedCollIndex + 1, currentCollections.length - 1);
          currentColl = currentCollections[selectedCollIndex];
          selectedAttrIndex = 0;
          updateAttributes();
        } else if (focusedPanel === 'attr' && currentAttributes.length > 0) {
          selectedAttrIndex = Math.min(selectedAttrIndex + 1, currentAttributes.length - 1);
          currentAttr = currentAttributes[selectedAttrIndex];
        }
        renderAll();
        return;
      }

      if (key.name === 'k' || key.name === 'up') {
        if (focusedPanel === 'db' && schema.databases.length > 0) {
          selectedDbIndex = Math.max(selectedDbIndex - 1, 0);
          currentDb = schema.databases[selectedDbIndex];
          selectedCollIndex = 0;
          selectedAttrIndex = 0;
          updateCollections();
        } else if (focusedPanel === 'coll' && currentCollections.length > 0) {
          selectedCollIndex = Math.max(selectedCollIndex - 1, 0);
          currentColl = currentCollections[selectedCollIndex];
          selectedAttrIndex = 0;
          updateAttributes();
        } else if (focusedPanel === 'attr' && currentAttributes.length > 0) {
          selectedAttrIndex = Math.max(selectedAttrIndex - 1, 0);
          currentAttr = currentAttributes[selectedAttrIndex];
        }
        renderAll();
        return;
      }

      // Quick continue with 'c'
      if (key.name === 'c') {
        continueBtn.emit('press');
        return;
      }

      // Toggle encryption with 'e'
      if (key.name === 'e' && currentAttr && currentAttr.type !== 'relationship') {
        const mod = getOrCreateModification();
        if (mod && mod.modified.type === 'string') {
          mod.modified.encrypt = !mod.modified.encrypt;
          renderAll();
        }
        return;
      }

      // Change type with 't'
      if (key.name === 't' && currentAttr && currentAttr.type !== 'relationship') {
        const mod = getOrCreateModification();
        if (mod) {
          const currentTypeIdx = MODIFIABLE_TYPES.indexOf(mod.modified.type);
          const nextIdx = (currentTypeIdx + 1) % MODIFIABLE_TYPES.length;
          const newType = MODIFIABLE_TYPES[nextIdx];

          // Check if conversion is supported
          if (isTypeConversionSupported(mod.original.type, newType)) {
            mod.modified.type = newType;
            // Reset type-specific values
            if (newType !== 'string') {
              mod.modified.encrypt = false;
              mod.modified.size = undefined;
            } else {
              mod.modified.size = mod.original.size || 256;
            }
            if (newType !== 'integer' && newType !== 'float') {
              mod.modified.min = undefined;
              mod.modified.max = undefined;
            }
            if (newType !== 'enum') {
              mod.modified.elements = undefined;
            }
          }
          renderAll();
        }
        return;
      }
    };

    screen.on('keypress', keyHandler);

    const cleanup = () => {
      screen.removeListener('keypress', keyHandler);
      while (screen.children.length > 0) {
        screen.children[0].destroy();
      }
      screen.render();
    };

    // Button handlers
    continueBtn.on('press', () => {
      // Filter to only include actual modifications
      const finalMods = new Map<string, AttributeModification>();
      for (const [key, mod] of modifications) {
        if (isModified(mod)) {
          // Validate before accepting
          const errors = validateModification(mod);
          if (errors.length > 0) {
            editorBox.setContent(`{red-fg}Error: ${errors[0]}{/red-fg}`);
            screen.render();
            return;
          }
          finalMods.set(key, mod);
        }
      }

      cleanup();
      resolve({
        cancelled: false,
        modifications: finalMods.size > 0 ? finalMods : undefined,
      });
    });

    cancelBtn.on('press', () => {
      cleanup();
      resolve({ cancelled: true });
    });

    resetBtn.on('press', () => {
      modifications.clear();
      renderAll();
    });

    updateCollections();
    updateFocusBorders();
    renderAll();
    dbBox.focus();
  });
}
