import type {BrowserWindow, Menu, MenuItemConstructorOptions} from 'electron';

/** Context menu for copying decoded images and selected/editable text in Studio. */
export function attachChatImageMenu(
  window: BrowserWindow,
  menu: Pick<typeof Menu, 'buildFromTemplate'>,
): void {
  window.webContents.on('context-menu', (_event, params) => {
    const template: MenuItemConstructorOptions[] = [];
    if (params.mediaType === 'image' && params.hasImageContents) {
      template.push({
        label: '复制图片',
        click: () => window.webContents.copyImageAt(params.x, params.y),
      });
    }
    const hasSelection = Boolean(String(params.selectionText || '').trim());
    if (params.isEditable) {
      if (hasSelection) {
        template.push({label: '剪切', role: 'cut'});
        template.push({label: '复制', role: 'copy'});
      }
      template.push({label: '粘贴', role: 'paste'});
      template.push({label: '全选', role: 'selectAll'});
    } else if (hasSelection) {
      template.push({label: '复制', role: 'copy'});
    }
    if (!template.length) {
      return;
    }
    menu.buildFromTemplate(template).popup({window});
  });
}
