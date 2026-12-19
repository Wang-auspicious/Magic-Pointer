'use strict';

interface PresetOption {
  value: string;
  mode?: import('../permission_mode').PermissionMode;
  name: string;
  description: string;
  detail?: string;
  label: string;
  primary?: boolean;
  confirm?: {title: string; description: string};
  badge?: string;
  action?: string;
  shortcut?: string;
}

const PRESETS: PresetOption[] = [
  {
    value: 'auto',
    mode: 'accept_reversible',
    name: '自动',
    label: 'Auto',
    description: 'Learning harness handles permission decisions',
    detail: 'Permission reviews use the selected model and count toward usage.',
    primary: true,
    badge: 'Start',
    shortcut: '1',
  },
  {
    value: 'read-only',
    mode: 'safe',
    name: '手动',
    label: 'Manual',
    description: 'Always ask before making changes',
    primary: false,
    shortcut: '2',
  },
  {
    value: 'workspace-write',
    mode: 'default',
    name: '接受编辑',
    label: 'Accept edits',
    description: 'Automatically accept all file edits',
    primary: true,
    shortcut: '3',
  },
  {
    value: 'plan',
    mode: 'plan',
    name: '计划模式',
    label: 'Plan',
    description: 'Create a plan before making changes',
    primary: true,
    shortcut: '4',
  },
  {
    value: 'danger-full-access',
    mode: 'bypass',
    name: '完全访问',
    label: 'Bypass permissions',
    description: 'Accepts all permissions',
    primary: true,
    action: 'Enable',
    confirm: {
      title: '确认启用 Full access？',
      description:
        '启用 Full access 后，agent 将减少确认步骤，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任当前任务时使用。',
    },
  },
];

const PRIMARY_PRESETS = PRESETS.filter(option => option.primary === true);

const CUSTOM_OPTION: PresetOption = {
  value: 'custom',
  name: '自定义',
  label: '自定义',
  description: '当前权限设置不匹配任何预设。',
};

function optionOf(value: string): PresetOption | undefined {
  if (value === 'custom') {
    return CUSTOM_OPTION;
  }
  return PRESETS.find(option => option.value === value);
}

function presetSvg(option: PresetOption): string {
  const paths: Record<string, string> = {
    plan: 'M5 6h9M5 11h9M5 16h6M17 5v12M14.5 14.5 17 17l2.5-2.5',
    'read-only':
      'M12 3 5 6v5.5c0 4 2.8 7.3 7 8.5 4.2-1.2 7-4.5 7-8.5V6l-7-3Zm-3 8.5 2 2 4-4',
    'workspace-write':
      'M3 8a2 2 0 0 1 2-2h3l2 2h9a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Zm10.5 7.5 4-4 1.5 1.5-4 4-2 .5.5-2Z',
    'danger-full-access':
      'M12 3 5 6v5.5c0 4 2.8 7.3 7 8.5 4.2-1.2 7-4.5 7-8.5V6l-7-3Zm0 5v5m0 3v.1',
    custom: 'M4 7h9m4 0h3M4 12h3m4 0h9M4 17h11m4 0h1M15 5v4M9 10v4m8 1v4',
  };
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[option.value] || paths.custom}" /></svg>`;
}

function presetForMode(
  mode: unknown,
): import('../permission_mode').PermissionPreset | undefined {
  return PRESETS.find(option => option.mode === mode)?.value as
    import('../permission_mode').PermissionPreset | undefined;
}

const PermissionPresets = {
  PRESETS,
  PRIMARY_PRESETS,
  optionOf,
  presetSvg,
  presetForMode,
};
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PermissionPresets;
}
if (typeof globalThis !== 'undefined') {
  (
    globalThis as typeof globalThis & {
      PermissionPresets?: typeof PermissionPresets;
    }
  ).PermissionPresets = PermissionPresets;
}
