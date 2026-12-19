declare global {
  interface Window {
    ModelConnections: {
      mount(
        container: HTMLElement,
        settings: Record<string, any>,
        api: Pick<
          MagicPointerDashboardApi,
          | 'connectModel'
          | 'testModelConnection'
          | 'modelsCatalog'
          | 'listModelConnectionModels'
          | 'discoverLocalModels'
          | 'quickConnectModel'
          | 'removeModelConnection'
          | 'setDefaultModelConnection'
        > | null,
        onSaved: (
          response: import('../model_connection').ModelConnectionResponse,
        ) => void,
      ): void;
    };
  }
}

window.ModelConnections = (() => {
  type Input = import('../model_connection').ModelConnectionInput;
  type Profile = import('../model_connection').ConnectedModelProfile;
  type Response = import('../model_connection').ModelConnectionResponse;
  type DiscoveredSource =
    import('../local_model_discovery').DiscoveredModelSource;
  type Api = Pick<
    MagicPointerDashboardApi,
    | 'connectModel'
    | 'testModelConnection'
    | 'modelsCatalog'
    | 'listModelConnectionModels'
    | 'discoverLocalModels'
    | 'quickConnectModel'
    | 'removeModelConnection'
    | 'setDefaultModelConnection'
  >;

  const presets: Record<
    string,
    {name: string; url: string; mode: Input['apiMode']; model: string}
  > = {
    magpie: {
      name: 'Magpie 本地网关',
      url: 'http://127.0.0.1:3425/v1',
      mode: 'chat-completions',
      model: 'auto/deepseek-v4.1-flash',
    },
    'opencode-go': {
      name: 'OpenCode Go',
      url: 'https://opencode.ai/zen/go/v1',
      mode: 'chat-completions',
      model: 'deepseek-v4.1-flash',
    },
    'opencode-zen': {
      name: 'OpenCode Zen',
      url: 'https://opencode.ai/zen/v1',
      mode: 'chat-completions',
      model: '',
    },
    deepseek: {
      name: 'DeepSeek',
      url: 'https://api.deepseek.com/v1',
      mode: 'chat-completions',
      model: 'deepseek-chat',
    },
    openrouter: {
      name: 'OpenRouter',
      url: 'https://openrouter.ai/api/v1',
      mode: 'chat-completions',
      model: 'anthropic/claude-sonnet-4.6',
    },
    openai: {
      name: 'OpenAI',
      url: 'https://api.openai.com/v1',
      mode: 'responses',
      model: 'gpt-5.4',
    },
    anthropic: {
      name: 'Anthropic',
      url: 'https://api.anthropic.com/v1',
      mode: 'messages',
      model: 'claude-sonnet-4-6',
    },
    moonshot: {
      name: 'Kimi / Moonshot',
      url: 'https://api.moonshot.cn/v1',
      mode: 'chat-completions',
      model: 'kimi-k2.5',
    },
    zhipu: {
      name: '智谱 GLM',
      url: 'https://open.bigmodel.cn/api/paas/v4',
      mode: 'chat-completions',
      model: 'glm-5-turbo',
    },
    qwen: {
      name: '通义千问 Qwen',
      url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      mode: 'chat-completions',
      model: 'qwen-max',
    },
    minimax: {
      name: 'MiniMax',
      url: 'https://api.minimaxi.com/v1',
      mode: 'chat-completions',
      model: 'MiniMax-M2.5',
    },
    siliconflow: {
      name: '硅基流动 SiliconFlow',
      url: 'https://api.siliconflow.cn/v1',
      mode: 'chat-completions',
      model: 'deepseek-ai/DeepSeek-V3',
    },
    groq: {
      name: 'Groq',
      url: 'https://api.groq.com/openai/v1',
      mode: 'chat-completions',
      model: 'openai/gpt-oss-120b',
    },
    xai: {
      name: 'xAI Grok',
      url: 'https://api.x.ai/v1',
      mode: 'chat-completions',
      model: 'grok-4',
    },
    google: {
      name: 'Google Gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai',
      mode: 'chat-completions',
      model: 'gemini-2.5-pro',
    },
    ollama: {
      name: 'Ollama 本地',
      url: 'http://127.0.0.1:11434/v1',
      mode: 'local',
      model: '',
    },
    lmstudio: {
      name: 'LM Studio 本地',
      url: 'http://127.0.0.1:1234/v1',
      mode: 'local',
      model: '',
    },
    custom: {
      name: '自定义 OpenAI 兼容',
      url: '',
      mode: 'chat-completions',
      model: '',
    },
  };

  let draft: Input | null = null;
  let busy = false;
  let message = '';
  let failed = false;
  let redraw: (() => void) | undefined;
  let advancedOpen = false;
  let manualModel = false;
  let catalog: MagicPointerModelGroup[] = [];
  let discoveredModels: string[] = [];
  let modelsLoading = false;
  let discoveryVersion = 0;

  let localSources: DiscoveredSource[] = [];
  let scanningLocal = false;
  let scanDone = false;
  let armedRemoveId = '';
  let armedRemoveTimer: ReturnType<typeof setTimeout> | undefined;

  const t = (en: string, zh: string): string =>
    document.documentElement.lang.startsWith('zh') ? zh : en;
  const escape = (value: unknown): string =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  function fresh(provider = 'deepseek'): Input {
    const preset = presets[provider] || presets.custom;
    return {
      displayName: preset.name,
      provider,
      baseUrl: preset.url,
      model: preset.model,
      apiMode: preset.mode,
      useLocalOpenCode: false,
      makeDefault: true,
    };
  }

  function clearArmedRemove(): void {
    armedRemoveId = '';
    if (armedRemoveTimer) {
      clearTimeout(armedRemoveTimer);
      armedRemoveTimer = undefined;
    }
  }

  function mount(
    container: HTMLElement,
    settings: Record<string, any>,
    api: Api | null,
    onSaved: (response: Response) => void,
  ): void {
    const profiles: Profile[] = settings.models?.profiles || [];
    const defaultId = settings.models?.defaultProfileId;

    const modelChoices = (input: Input): string[] => {
      const profile = profiles.find(
        item =>
          item.id === input.profileId &&
          item.provider === input.provider &&
          item.baseUrl === input.baseUrl &&
          item.apiMode === input.apiMode,
      );
      const entries = catalog
        .filter(group =>
          input.profileId
            ? Boolean(profile && group.profileId === profile.id)
            : group.provider === input.provider,
        )
        .flatMap(group => group.models.map(model => model.id));
      const known = [
        ...new Set([
          ...discoveredModels,
          ...entries,
          ...(profile?.models || [])
            .map(model => String(model.id || ''))
            .filter(Boolean),
        ]),
      ];
      return known.length && input.model && !known.includes(input.model)
        ? [...known, input.model]
        : known;
    };

    const runLocalScan = async (): Promise<void> => {
      if (!api?.discoverLocalModels || scanningLocal) {
        return;
      }
      scanningLocal = true;
      redraw?.();
      try {
        const res = await api.discoverLocalModels();
        if (res?.ok && Array.isArray(res.sources)) {
          localSources = res.sources;
        }
      } catch {
        // Non-fatal: manual connection remains available.
      } finally {
        scanningLocal = false;
        scanDone = true;
        redraw?.();
      }
    };

    const runQuickConnect = async (
      sourceRefs: string[],
      makeDefault = false,
    ): Promise<void> => {
      if (busy || !api?.quickConnectModel || !sourceRefs.length) {
        return;
      }
      busy = true;
      failed = false;
      message =
        sourceRefs.length > 1
          ? t(
              `Connecting ${sourceRefs.length} local sources…`,
              `正在一键接入 ${sourceRefs.length} 个本机模型来源…`,
            )
          : t('Connecting and syncing models…', '正在一键接入并同步模型列表…');
      redraw?.();
      let saved: Response | undefined;
      try {
        const response = await api.quickConnectModel({
          sourceRefs,
          makeDefault,
        });
        if (!response?.ok) {
          throw new Error(
            response?.error ||
              t('Could not connect the selected source.', '接入失败，请重试。'),
          );
        }
        failed = false;
        const count = response.connectedCount || sourceRefs.length;
        message =
          count > 1
            ? t(
                `Connected ${count} local model sources. Switch models anytime in chat.`,
                `已一键整合 ${count} 个本机模型来源，可直接在聊天框切换全部模型。`,
              )
            : t(
                'Connected and synced. Its models are now ready in chat.',
                '已接入并自动同步密钥，模型现可在对话中直接使用。',
              );
        saved = response;
      } catch (error) {
        failed = true;
        message = error instanceof Error ? error.message : String(error);
      } finally {
        busy = false;
        if (saved) {
          onSaved(saved);
        } else {
          redraw?.();
        }
      }
    };

    const renderDiscoverySection = (): string => {
      if (!api?.discoverLocalModels) {
        return '';
      }
      const actionable = localSources.filter(s => s.status !== 'connected');
      const rows = localSources
        .map(source => {
          const badges: string[] = [
            `<span class="mc-badge">${escape(source.sourceApp)}</span>`,
          ];
          if (source.liveOnline) {
            badges.push(
              `<span class="mc-badge mc-badge-live">${t('Live', '运行中')}</span>`,
            );
          }
          if (source.status === 'key_updated') {
            badges.push(
              `<span class="mc-badge mc-badge-warn">${t('New key found', '检测到新 Key')}</span>`,
            );
          }
          const metaBits = [
            source.models.length > 1
              ? t(
                  `${source.models.length} models`,
                  `${source.models.length} 个模型`,
                )
              : source.defaultModel,
            source.keyHint && source.keyHint !== 'Local'
              ? source.keyHint
              : source.baseUrl,
          ].filter(Boolean);
          const actionHtml =
            source.status === 'connected'
              ? `<span class="mc-synced-pill">${t('Synced', '已接入')}</span>`
              : `<button type="button" class="${source.status === 'key_updated' ? 'mc-btn-accent' : 'mc-btn-primary'}" data-model-quick-connect="${escape(source.sourceRef)}" ${busy ? 'disabled' : ''}>${
                  source.status === 'key_updated'
                    ? t('Sync key', '同步新 Key')
                    : t('Connect', '一键接入')
                }</button>`;
          return `<div class="mc-discover-row">
            <div class="mc-discover-info">
              <div class="mc-discover-title">
                <strong>${escape(source.displayName)}</strong>
                ${badges.join('')}
              </div>
              <small>${escape(metaBits.join(' · '))}</small>
            </div>
            <div class="mc-discover-action">${actionHtml}</div>
          </div>`;
        })
        .join('');

      return `<div class="mc-card">
        <div class="mc-card-head">
          <div>
            <h3>${t('Detected on this computer', '本机已发现的 Agent 与模型')}</h3>
            <p class="mc-sub">${t(
              'Zero-setup import from Magpie, OpenCode, Pi, Claude Code, Codex, and Ollama. Linked keys stay in sync automatically.',
              '自动识别 Magpie、OpenCode、Pi、Claude Code、Codex 与 Ollama 配置，一键整合且密钥自动跟随更新。',
            )}</p>
          </div>
          <div class="mc-head-actions">
            ${
              actionable.length > 1
                ? `<button type="button" class="mc-btn-primary" data-model-connect-all ${busy ? 'disabled' : ''}>${t(`Connect all (${actionable.length})`, `一键全部接入 (${actionable.length})`)}</button>`
                : ''
            }
            <button type="button" class="mc-btn-ghost" data-model-rescan ${scanningLocal || busy ? 'disabled' : ''}>${scanningLocal ? t('Scanning…', '扫描中…') : t('Rescan', '重新扫描')}</button>
          </div>
        </div>
        <div class="mc-discover-list">${
          rows ||
          `<p class="mc-empty">${
            scanningLocal && !scanDone
              ? t('Scanning local agent configurations…', '正在扫描本机 Agent 与本地模型…')
              : t(
                  'No local agent configs found yet. Sign in to OpenCode / Magpie / Ollama or add an API key below.',
                  '暂未扫描到已登录的本机 Agent 配置，可在下方粘贴任意服务商 API Key。',
                )
          }</p>`
        }</div>
      </div>`;
    };

    const render = (): void => {
      if (!container.isConnected) {
        return;
      }
      const active = container.contains(document.activeElement)
        ? document.activeElement
        : null;
      const focusName =
        active instanceof HTMLInputElement ||
        active instanceof HTMLSelectElement
          ? active.name
          : '';
      const caret =
        active instanceof HTMLInputElement &&
        ['text', 'password'].includes(active.type)
          ? [active.selectionStart, active.selectionEnd]
          : null;

      container.className = 'model-connections';
      container.innerHTML = `<section aria-label="${t('Model connections', '模型连接')}">
        ${renderDiscoverySection()}
        <div class="mc-card">
          <div class="mc-card-head">
            <div>
              <h3>${t('Connected providers', '已接入的模型服务')}</h3>
              <p class="mc-sub">${t(
                'Models from every connected provider appear together in the chat switcher.',
                '所有已接入来源的模型都会汇总到聊天输入框的模型菜单中，随时一键切换。',
              )}</p>
            </div>
            <button type="button" data-model-add ${busy ? 'disabled' : ''}>+ ${t('Add API key', '手动添加 Key')}</button>
          </div>
          <div class="model-connections-list">${
            profiles
              .map(profile => {
                const isDefault = profile.id === defaultId;
                const modelCount = Array.isArray(profile.models)
                  ? profile.models.length
                  : 0;
                const syncBadge = profile.sourceLabel
                  ? `<span class="mc-badge">${t(`Auto-sync · ${profile.sourceLabel}`, `跟随 ${profile.sourceLabel}`)}</span>`
                  : '';
                const subline = [
                  profile.model,
                  modelCount > 1
                    ? t(`${modelCount} models`, `共 ${modelCount} 个模型`)
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ');
                const isArmed = armedRemoveId === profile.id;
                return `<div class="model-connection-row">
                  <div class="mc-discover-info">
                    <div class="mc-discover-title">
                      <strong>${escape(profile.displayName)}</strong>
                      ${isDefault ? `<span class="model-connection-default">${t('Default', '默认')}</span>` : ''}
                      ${syncBadge}
                    </div>
                    <small>${escape(subline)}</small>
                  </div>
                  <div class="mc-row-actions">
                    ${
                      !isDefault && api?.setDefaultModelConnection
                        ? `<button type="button" class="mc-btn-ghost" data-model-set-default="${escape(profile.id)}" ${busy ? 'disabled' : ''}>${t('Set default', '设为默认')}</button>`
                        : ''
                    }
                    <button type="button" data-model-edit="${escape(profile.id)}" ${busy ? 'disabled' : ''}>${t('Change model', '更换模型')}</button>
                    ${
                      api?.removeModelConnection && profiles.length > 1
                        ? `<button type="button" class="mc-btn-ghost mc-btn-danger ${isArmed ? 'is-armed' : ''}" data-model-remove="${escape(profile.id)}" ${busy ? 'disabled' : ''}>${isArmed ? t('Confirm remove', '确认移除') : t('Remove', '移除')}</button>`
                        : ''
                    }
                  </div>
                </div>`;
              })
              .join('') ||
            `<p class="model-connection-hint">${t('Connect a provider above or add an API key to start using Learning harness.', '在上方一键接入本机来源，或手动添加 API Key 即可使用 Learning harness。')}</p>`
          }</div>
          ${draft ? formMarkup(draft, modelChoices(draft)) : ''}
        </div>
        <p class="model-connection-status" role="status" data-error="${failed}" ${message ? '' : 'hidden'}>${escape(message)}</p>
      </section>`;

      const form = container.querySelector<HTMLFormElement>('form');
      const credential = form?.elements.namedItem(
        'credential',
      ) as HTMLInputElement | null;
      if (credential) {
        credential.value = draft?.credential || '';
      }

      container
        .querySelector('[data-model-rescan]')
        ?.addEventListener('click', () => {
          void runLocalScan();
        });

      container
        .querySelector('[data-model-connect-all]')
        ?.addEventListener('click', () => {
          const refs = localSources
            .filter(s => s.status !== 'connected')
            .map(s => s.sourceRef);
          void runQuickConnect(refs, !defaultId);
        });

      container
        .querySelectorAll<HTMLButtonElement>('[data-model-quick-connect]')
        .forEach(button => {
          button.addEventListener('click', () => {
            const ref = button.dataset.modelQuickConnect;
            if (ref) {
              void runQuickConnect([ref], !defaultId);
            }
          });
        });

      container
        .querySelectorAll<HTMLButtonElement>('[data-model-set-default]')
        .forEach(button => {
          button.addEventListener('click', async () => {
            const id = button.dataset.modelSetDefault;
            if (!id || busy || !api?.setDefaultModelConnection) {
              return;
            }
            busy = true;
            render();
            try {
              const response = await api.setDefaultModelConnection(id);
              if (!response?.ok) {
                throw new Error(response?.error || t('Update failed.', '切换默认失败。'));
              }
              failed = false;
              message = t('Default provider updated.', '已切换默认模型服务。');
              busy = false;
              onSaved(response);
            } catch (error) {
              busy = false;
              failed = true;
              message = error instanceof Error ? error.message : String(error);
              redraw?.();
            }
          });
        });

      container
        .querySelectorAll<HTMLButtonElement>('[data-model-remove]')
        .forEach(button => {
          button.addEventListener('click', async () => {
            const id = button.dataset.modelRemove;
            if (!id || busy || !api?.removeModelConnection) {
              return;
            }
            if (armedRemoveId !== id) {
              clearArmedRemove();
              armedRemoveId = id;
              armedRemoveTimer = setTimeout(() => {
                clearArmedRemove();
                redraw?.();
              }, 4000);
              render();
              return;
            }
            clearArmedRemove();
            busy = true;
            render();
            try {
              const response = await api.removeModelConnection(id);
              if (!response?.ok) {
                throw new Error(response?.error || t('Remove failed.', '移除失败。'));
              }
              failed = false;
              message = t('Connection removed.', '已移除该模型连接。');
              busy = false;
              onSaved(response);
            } catch (error) {
              busy = false;
              failed = true;
              message = error instanceof Error ? error.message : String(error);
              redraw?.();
            }
          });
        });

      container
        .querySelector('[data-model-add]')
        ?.addEventListener('click', () => {
          draft = fresh();
          advancedOpen = false;
          manualModel = false;
          discoveredModels = [];
          modelsLoading = false;
          discoveryVersion++;
          message = '';
          render();
        });

      container
        .querySelectorAll<HTMLButtonElement>('[data-model-edit]')
        .forEach(button => {
          button.addEventListener('click', () => {
            const profile = profiles.find(
              item => item.id === button.dataset.modelEdit,
            );
            if (!profile) {
              return;
            }
            draft = {
              profileId: profile.id,
              displayName: profile.displayName,
              provider: profile.provider,
              baseUrl: profile.baseUrl,
              model: profile.model,
              apiMode: profile.apiMode,
              sourceRef: profile.sourceRef,
              sourceLabel: profile.sourceLabel,
              makeDefault: profile.id === defaultId,
              useLocalOpenCode: false,
            };
            message = '';
            advancedOpen = false;
            manualModel = false;
            discoveredModels = [];
            modelsLoading = false;
            discoveryVersion++;
            render();
          });
        });

      form?.addEventListener('input', event => {
        draft = readForm(form, draft!);
        if (
          (event.target as HTMLInputElement).name === 'credential' &&
          draft.credential
        ) {
          draft.useLocalOpenCode = false;
          const local = form.elements.namedItem(
            'useLocalOpenCode',
          ) as HTMLInputElement | null;
          if (local) {
            local.checked = false;
          }
        }
        message = '';
        const status = container.querySelector<HTMLElement>(
          '.model-connection-status',
        );
        if (status) {
          status.hidden = true;
        }
      });

      form
        ?.querySelector('[name="preset"]')
        ?.addEventListener('change', event => {
          const selected = (event.target as HTMLSelectElement).value;
          draft = {
            ...fresh(selected),
            profileId: draft?.profileId,
            credential: '',
            useLocalOpenCode: false,
          };
          advancedOpen = selected === 'custom';
          manualModel = false;
          discoveredModels = [];
          modelsLoading = false;
          discoveryVersion++;
          render();
        });

      form
        ?.querySelector('[data-model-choice]')
        ?.addEventListener('change', event => {
          if ((event.target as HTMLSelectElement).value === '__custom__') {
            manualModel = true;
            draft = {...draft!, model: ''};
            render();
            container
              .querySelector<HTMLInputElement>('[name="model"]')
              ?.focus();
          }
        });

      form?.querySelector('details')?.addEventListener('toggle', event => {
        advancedOpen = (event.target as HTMLDetailsElement).open;
      });

      form?.addEventListener(
        'invalid',
        event => {
          const details = (event.target as HTMLElement).closest('details');
          if (details) {
            details.open = true;
          }
        },
        true,
      );

      form
        ?.querySelector('[data-model-discover]')
        ?.addEventListener('click', async () => {
          if (
            modelsLoading ||
            busy ||
            !draft ||
            !form ||
            !api?.listModelConnectionModels
          ) {
            return;
          }
          draft = readForm(form, draft);
          const input = {...draft};
          const request = ++discoveryVersion;
          const current = () =>
            request === discoveryVersion &&
            draft &&
            [
              'provider',
              'baseUrl',
              'apiMode',
              'credential',
              'profileId',
              'useLocalOpenCode',
            ].every(
              key => draft![key as keyof Input] === input[key as keyof Input],
            );
          modelsLoading = true;
          message = '';
          render();
          try {
            const response = await api.listModelConnectionModels(input);
            if (!current() || !draft) {
              return;
            }
            if (!response.ok) {
              throw new Error(
                response.error ||
                  t(
                    'Could not fetch models. You can enter a model manually.',
                    '未能获取模型，可以手动输入模型名称。',
                  ),
              );
            }
            discoveredModels = (response.models || []).map(model => model.id);
            if (!draft.model && discoveredModels.length) {
              draft.model = discoveredModels[0];
            }
            manualModel = discoveredModels.length === 0;
            failed = false;
            message = discoveredModels.length
              ? ''
              : t(
                  'No models returned. Enter the model name from your provider.',
                  '服务商未返回模型，请输入其提供的模型名称。',
                );
          } catch (error) {
            if (current()) {
              failed = true;
              message = error instanceof Error ? error.message : String(error);
            }
          } finally {
            if (request === discoveryVersion) {
              modelsLoading = false;
              redraw?.();
            }
          }
        });

      form
        ?.querySelector('[name="useLocalOpenCode"]')
        ?.addEventListener('change', () => render());
      form
        ?.querySelector('[name="apiMode"]')
        ?.addEventListener('change', () => render());
      form
        ?.querySelector('[data-model-cancel]')
        ?.addEventListener('click', () => {
          draft = null;
          discoveryVersion++;
          modelsLoading = false;
          message = '';
          render();
        });

      const submit = async (test: boolean): Promise<void> => {
        if (busy || !draft || !form?.reportValidity()) {
          return;
        }
        draft = readForm(form, draft);
        const input = {...draft};
        busy = true;
        failed = false;
        message = test
          ? t('Testing connection…', '正在测试连接…')
          : t('Testing and saving…', '正在测试并保存…');
        render();
        let saved: Response | undefined;
        try {
          const verified = await api?.testModelConnection?.(input);
          if (!verified?.ok) {
            throw new Error(
              verified?.error ||
                t(
                  'The connection could not be verified.',
                  '连接验证失败，请检查服务和密钥。',
                ),
            );
          }
          const response = test ? verified : await api?.connectModel?.(input);
          if (!response?.ok) {
            throw new Error(
              response?.error ||
                t(
                  'The model connection bridge is unavailable.',
                  '模型连接通道不可用。',
                ),
            );
          }
          message = test
            ? `${t('Connection verified', '连接验证成功')} · ${response.usedBackend} · ${((response.latencyMs || 0) / 1000).toFixed(1)}s`
            : t(
                'Connection saved. You can select its models in the composer.',
                '连接已保存，可在输入框的模型菜单中选择。',
              );
          if (!test) {
            draft = null;
            saved = response;
          }
        } catch (error) {
          failed = true;
          message = error instanceof Error ? error.message : String(error);
        } finally {
          busy = false;
          if (saved) {
            render();
            onSaved(saved);
          } else {
            redraw?.();
          }
        }
      };

      form?.addEventListener('submit', event => {
        event.preventDefault();
        void submit(false);
      });
      form
        ?.querySelector('[data-model-test]')
        ?.addEventListener('click', () => void submit(true));

      const focusTarget = focusName
        ? form?.elements.namedItem(focusName)
        : null;
      if (
        focusTarget instanceof HTMLInputElement ||
        focusTarget instanceof HTMLSelectElement
      ) {
        focusTarget.focus();
        if (
          caret &&
          focusTarget instanceof HTMLInputElement &&
          ['text', 'password'].includes(focusTarget.type)
        ) {
          focusTarget.setSelectionRange(caret[0], caret[1]);
        }
      }
    };

    redraw = render;
    render();
    void runLocalScan();
    void api
      ?.modelsCatalog?.()
      .then(response => {
        if (!container.isConnected || !response.catalog) {
          return;
        }
        catalog = response.catalog.groups || [];
        if (!draft && !busy) {
          render();
        }
      })
      .catch(() => {});
  }

  function formMarkup(input: Input, models: string[]): string {
    const selected = presets[input.provider] ? input.provider : 'custom';
    const field = (
      name: keyof Input,
      label: string,
      placeholder = '',
    ): string =>
      `<label>${label}<input name="${name}" value="${escape(input[name])}" placeholder="${escape(placeholder)}" required autocomplete="off" spellcheck="false"></label>`;
    return `<form class="model-connection-form"><fieldset ${busy ? 'disabled' : ''}>
      <label>${t('Provider', '服务商')}<select name="preset">${Object.entries(
        presets,
      )
        .map(
          ([id, preset]) =>
            `<option value="${id}" ${id === selected ? 'selected' : ''}>${preset.name}</option>`,
        )
        .join('')}</select></label>
      ${input.apiMode !== 'local' ? `<label>${t('API key', 'API 密钥')}<input name="credential" type="password" autocomplete="new-password" placeholder="${input.profileId ? t('Leave blank to keep the saved key', '留空以保留已存密钥') : t('Paste your provider API key', '粘贴服务商 API 密钥')}"></label>` : `<p class="model-connection-hint">${t('Local models do not need an API key.', '本地模型无需 API 密钥。')}</p>`}
      ${models.length && !manualModel ? `<label>${t('Model', '模型')}<select name="model" data-model-choice>${models.map(model => `<option value="${escape(model)}" ${model === input.model ? 'selected' : ''}>${escape(model)}</option>`).join('')}<option value="__custom__">${t('Other model…', '其他模型…')}</option></select></label>` : field('model', t('Model', '模型'), t('Choose or enter a model', '选择或输入模型名称'))}
      <button type="button" class="model-connection-discover" data-model-discover ${modelsLoading ? 'disabled' : ''}>${modelsLoading ? t('Fetching models…', '正在获取模型…') : t('Fetch models', '获取模型列表')}</button>
      <details class="model-connection-advanced" ${advancedOpen ? 'open' : ''}><summary>${t('Advanced', '高级设置')}</summary><div>
      ${field('displayName', t('Connection name', '连接名称'))}
      ${field('baseUrl', t('Service address', '服务地址'), 'https://…/v1')}
      <label>${t('API protocol', 'API 协议')}<select name="apiMode">${[
        ['chat-completions', 'Chat Completions'],
        ['responses', 'Responses'],
        ['messages', 'Anthropic Messages'],
        ['local', t('Local · no key', '本地 · 无需密钥')],
      ]
        .map(
          ([id, label]) =>
            `<option value="${id}" ${id === input.apiMode ? 'selected' : ''}>${label}</option>`,
        )
        .join('')}</select></label>
      ${selected === 'opencode-go' ? `<label class="model-connection-check"><input type="checkbox" name="useLocalOpenCode" ${input.useLocalOpenCode ? 'checked' : ''}>${t('Use the OpenCode Go account on this computer', '使用本机已登录的 OpenCode Go 账户')}</label>` : ''}
      <label class="model-connection-check"><input type="checkbox" name="makeDefault" ${input.makeDefault ? 'checked' : ''}>${t('Use as the default for new chats', '作为新对话的默认连接')}</label>
      <button type="button" data-model-test>${t('Test only', '仅测试连接')}</button>
      </div></details>
      <p class="model-connection-hint">${t('Keys stay in encrypted local storage. Test connection sends a small request to the selected provider.', '密钥加密保存在本机。测试连接会向所选服务商发送一次小请求。')}</p>
      <div class="model-connection-actions"><button type="button" data-model-cancel>${t('Cancel', '取消')}</button><button type="submit">${t('Test and save', '测试并保存')}</button></div>
    </fieldset></form>`;
  }

  function readForm(form: HTMLFormElement, previous: Input): Input {
    const value = (name: string): string =>
      (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement)
        ?.value || '';
    const checked = (name: string): boolean =>
      (form.elements.namedItem(name) as HTMLInputElement)?.checked === true;
    return {
      ...previous,
      displayName: value('displayName'),
      baseUrl: value('baseUrl'),
      model: value('model'),
      apiMode: value('apiMode') as Input['apiMode'],
      credential: value('credential'),
      useLocalOpenCode: checked('useLocalOpenCode'),
      makeDefault: checked('makeDefault'),
    };
  }

  return {mount};
})();
