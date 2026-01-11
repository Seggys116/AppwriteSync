/**
 * Shared Button Component
 *
 * Creates a styled button element for use across UI screens.
 */

import blessed from 'blessed';
import { buttonStyle } from '../theme.js';

/**
 * Create a styled button with focus/blur effects
 */
export function createButton(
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
