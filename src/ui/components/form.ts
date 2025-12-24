import blessed from 'blessed';
import { theme } from '../theme.js';

export interface FormField {
  label: string;
  name: string;
  type: 'text' | 'password' | 'select';
  options?: string[];  // For select type
  value?: string;
}

export interface FormOptions {
  parent: blessed.Widgets.Node;
  label: string;
  fields: FormField[];
  top: number | string;
  left: number | string;
  width: number | string;
  height: number | string;
  onSubmit?: (values: Record<string, string>) => void;
  onCancel?: () => void;
}

export function createForm(options: FormOptions): {
  form: blessed.Widgets.FormElement<any>;
  inputs: Record<string, blessed.Widgets.TextboxElement>;
  focus: () => void;
  getValues: () => Record<string, string>;
} {
  const form = blessed.form({
    parent: options.parent,
    label: ` ${options.label} `,
    top: options.top,
    left: options.left,
    width: options.width,
    height: options.height,
    border: { type: 'line' },
    style: {
      border: { fg: theme.border },
      label: { fg: theme.title, bold: true } as any,
    },
    keys: true,
  }) as blessed.Widgets.FormElement<any>;

  const inputs: Record<string, blessed.Widgets.TextboxElement> = {};
  let currentTop = 1;

  for (const field of options.fields) {
    // Label
    blessed.text({
      parent: form,
      content: field.label + ':',
      top: currentTop,
      left: 2,
      style: { fg: theme.label },
    });

    // Input
    if (field.type === 'text' || field.type === 'password') {
      const input = blessed.textbox({
        parent: form,
        name: field.name,
        top: currentTop,
        left: field.label.length + 4,
        width: '60%',
        height: 1,
        inputOnFocus: true,
        censor: field.type === 'password',
        style: {
          fg: theme.highlight,
          bg: 'black',
          focus: {
            bg: theme.primary,
            fg: 'black',
          },
        },
        value: field.value || '',
      });
      inputs[field.name] = input;
    }

    currentTop += 2;
  }

  // Buttons
  const submitBtn = blessed.button({
    parent: form,
    content: ' Save ',
    top: currentTop + 1,
    left: 2,
    shrink: true,
    padding: { left: 1, right: 1 },
    style: {
      fg: 'black',
      bg: theme.success,
      focus: {
        bg: 'white',
        fg: 'black',
      },
    },
    mouse: true,
    keys: true,
  });

  const cancelBtn = blessed.button({
    parent: form,
    content: ' Cancel ',
    top: currentTop + 1,
    left: 12,
    shrink: true,
    padding: { left: 1, right: 1 },
    style: {
      fg: 'black',
      bg: theme.muted,
      focus: {
        bg: 'white',
        fg: 'black',
      },
    },
    mouse: true,
    keys: true,
  });

  submitBtn.on('press', () => {
    const values: Record<string, string> = {};
    for (const [name, input] of Object.entries(inputs)) {
      values[name] = input.getValue();
    }
    options.onSubmit?.(values);
  });

  cancelBtn.on('press', () => {
    options.onCancel?.();
  });

  return {
    form,
    inputs,
    focus: () => {
      const firstInput = Object.values(inputs)[0];
      if (firstInput) firstInput.focus();
    },
    getValues: () => {
      const values: Record<string, string> = {};
      for (const [name, input] of Object.entries(inputs)) {
        values[name] = input.getValue();
      }
      return values;
    },
  };
}
