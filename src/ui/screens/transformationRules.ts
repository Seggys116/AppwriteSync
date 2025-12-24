import blessed from 'blessed';

export async function showTransformationRules(screen: blessed.Widgets.Screen): Promise<void> {
  return new Promise((resolve) => {
    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    // Placeholder screen
    const msgBox = blessed.message({
      parent: screen,
      top: 'center',
      left: 'center',
      width: '60%',
      height: 10,
      border: { type: 'line' },
      style: {
        border: { fg: 'yellow' },
      },
    });

    msgBox.display(
      '{center}{bold}{yellow-fg}Transformation Rules{/yellow-fg}{/bold}{/center}\n\n' +
      '{center}This feature is coming soon!{/center}\n\n' +
      '{center}For now, transformation rules are configured{/center}\n' +
      '{center}programmatically via proxy configuration.{/center}',
      0,
      () => {
        msgBox.destroy();
        screen.render();
        resolve();
      }
    );
  });
}
