import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {conversationFailureMessage} from '../electron/conversation_error';
import {streamModel} from '../electron/runtime/model';
import {
  discoverLocalModelSources,
  resolveLocalSourceByRef,
  findFreshLocalCredentialForEndpoint,
} from '../electron/local_model_discovery';
import {
  saveModelConnection,
  removeModelConnection,
  setDefaultModelConnection,
} from '../electron/model_connection';

const ROOT = path.resolve(__dirname, '..');

test('discoverLocalModelSources reads OpenCode, Magpie, Pi, Claude Code, and Codex configs without leaking raw secrets and flags stale keys as key_updated', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-discover-home-'));
  try {
    // 1. OpenCode auth.json with OpenCode Go + DeepSeek
    const ocDir = path.join(home, '.local', 'share', 'opencode');
    fs.mkdirSync(ocDir, {recursive: true});
    fs.writeFileSync(
      path.join(ocDir, 'auth.json'),
      JSON.stringify({
        'opencode-go': {type: 'api', key: 'oc_sk_fresh_opencode_key_999999'},
        deepseek: {type: 'api', key: 'sk-deepseek-fresh-1234567890'},
      }),
    );

    // 2. Pi agent auth.json + models.json (openrouter + cliproxy)
    const piDir = path.join(home, '.pi', 'agent');
    fs.mkdirSync(piDir, {recursive: true});
    fs.writeFileSync(
      path.join(piDir, 'auth.json'),
      JSON.stringify({
        openrouter: {type: 'api_key', key: 'sk-or-v1-test-openrouter-888888'},
      }),
    );
    fs.writeFileSync(
      path.join(piDir, 'models.json'),
      JSON.stringify({
        providers: {
          cliproxy: {
            baseUrl: 'http://127.0.0.1:8317',
            api: 'anthropic-messages',
            apiKey: 'cliproxy-local-token-xyz',
            models: [{id: 'claude-sonnet-4-6'}, {id: 'gemini-3-flash'}],
          },
        },
      }),
    );

    // 3. Claude Code settings.json pointing at a custom Anthropic relay
    const claudeDir = path.join(home, '.claude');
    fs.mkdirSync(claudeDir, {recursive: true});
    fs.writeFileSync(
      path.join(claudeDir, 'settings.json'),
      JSON.stringify({
        model: 'claude-sonnet-4-6',
        env: {
          ANTHROPIC_BASE_URL: 'https://relay.example.com/anthropic',
          ANTHROPIC_AUTH_TOKEN: 'sk-ant-relay-token-777777',
          ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-4-6',
        },
      }),
    );

    // 4. Codex config.toml + auth.json
    const codexDir = path.join(home, '.codex');
    fs.mkdirSync(codexDir, {recursive: true});
    fs.writeFileSync(
      path.join(codexDir, 'auth.json'),
      JSON.stringify({OPENAI_API_KEY: 'sk-codex-openai-666666'}),
    );
    fs.writeFileSync(
      path.join(codexDir, 'config.toml'),
      'model = "gpt-5.4"\n',
    );

    const existingProfiles = [
      {
        schemaVersion: 1,
        id: 'legacy-default',
        displayName: 'Legacy · deepseek-v4.1-flash',
        provider: 'opencode.ai',
        baseUrl: 'https://opencode.ai/zen/go/v1',
        model: 'deepseek-v4.1-flash',
        apiMode: 'chat-completions' as const,
        credentialRef: 'credential:model:legacy-default',
        enabled: true,
        overrides: {audioInput: 'auto', toolCalls: 'auto'},
        resolved: {audioInput: 'unknown', toolCalls: 'unknown', source: 'legacy', evidence: '', checkedAt: ''},
      },
    ];
    const creds = new Map<string, string>([
      ['credential:model:legacy-default', 'sk-expired-old-key-111111'],
    ]);

    const discovered = await discoverLocalModelSources({
      homeDir: home,
      env: {},
      profiles: existingProfiles,
      readCredential: ref => creds.get(ref) || null,
      probeLocalServers: false,
    });

    // Must never leak raw secrets in returned objects
    const serialized = JSON.stringify(discovered);
    assert.equal(serialized.includes('oc_sk_fresh_opencode_key_999999'), false);
    assert.equal(serialized.includes('sk-deepseek-fresh-1234567890'), false);
    assert.equal(serialized.includes('sk-or-v1-test-openrouter-888888'), false);
    assert.equal(serialized.includes('sk-ant-relay-token-777777'), false);
    assert.equal(serialized.includes('sk-codex-openai-666666'), false);

    // OpenCode Go must be matched to legacy-default and flagged as key_updated!
    const ocGo = discovered.find(item => item.sourceRef === 'opencode:opencode-go');
    assert.ok(ocGo, 'Must discover OpenCode Go from opencode/auth.json');
    assert.equal(ocGo.status, 'key_updated');
    assert.equal(ocGo.existingProfileId, 'legacy-default');
    assert.match(ocGo.keyHint, /oc_sk_.*9999/);

    // Other agents discovered cleanly as 'new'
    assert.ok(discovered.find(item => item.sourceRef === 'opencode:deepseek' && item.status === 'new'));
    assert.ok(discovered.find(item => item.sourceRef === 'pi-auth:openrouter' && item.status === 'new'));
    assert.ok(discovered.find(item => item.sourceRef === 'pi-model:cliproxy' && item.status === 'new'));
    assert.ok(discovered.find(item => item.sourceRef === 'claude-code:settings' && item.status === 'new'));
    assert.ok(discovered.find(item => item.sourceRef === 'codex:openai' && item.status === 'new'));

    // Main-process resolver retrieves the exact secret cleanly by sourceRef
    const resolved = await resolveLocalSourceByRef('opencode:opencode-go', {
      homeDir: home,
      env: {},
      probeLocalServers: false,
    });
    assert.ok(resolved);
    assert.equal(resolved.credential, 'oc_sk_fresh_opencode_key_999999');

    // Fresh credential lookup for stale OpenCode Go endpoint returns the newer key
    const healed = findFreshLocalCredentialForEndpoint(
      'https://opencode.ai/zen/go/v1',
      'sk-expired-old-key-111111',
      {homeDir: home, env: {}},
    );
    assert.ok(healed);
    assert.equal(healed.credential, 'oc_sk_fresh_opencode_key_999999');
    assert.equal(healed.sourceRef, 'opencode:opencode-go');
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('streamModel self-heals HTTP 401 api_key_expired once via refreshCredential without failing the turn', async () => {
  const seenAuth: string[] = [];
  const fakeFetch: typeof fetch = async (_url, init) => {
    const auth = new Headers(init?.headers).get('authorization') || '';
    seenAuth.push(auth);
    if (auth === 'Bearer sk-old-expired') {
      return new Response(
        JSON.stringify({
          error: {
            type: 'authentication_error',
            code: 'api_key_expired',
            message: 'This API key has expired.',
          },
        }),
        {status: 401, headers: {'content-type': 'application/json'}},
      );
    }
    return new Response(
      JSON.stringify({
        choices: [{message: {role: 'assistant', content: 'HEALED_OK'}, finish_reason: 'stop'}],
        usage: {prompt_tokens: 10, completion_tokens: 2, total_tokens: 12},
      }),
      {status: 200, headers: {'content-type': 'application/json'}},
    );
  };

  let persistedKey = '';
  const result = await streamModel({
    root: process.cwd(),
    config: {
      baseUrl: 'https://opencode.ai/zen/go/v1',
      model: 'deepseek-v4.1-flash',
      apiMode: 'chat-completions',
      credential: 'sk-old-expired',
      refreshCredential: () => {
        persistedKey = 'oc_sk_fresh_key';
        return persistedKey;
      },
    },
    system: 'test',
    messages: [{role: 'user', content: 'hi'}],
    tools: [],
    fetch: fakeFetch,
    firstByteTimeoutMs: 5000,
  });

  assert.equal(result.stop_reason, 'completed');
  assert.equal(result.text, 'HEALED_OK');
  assert.deepEqual(seenAuth, ['Bearer sk-old-expired', 'Bearer oc_sk_fresh_key']);
  assert.equal(persistedKey, 'oc_sk_fresh_key');
});

test('conversationFailureMessage translates HTTP 401 api_key_expired into actionable Chinese guidance', () => {
  const expiredMsg = conversationFailureMessage({
    ok: false,
    error:
      'backend_error:http_401:{"error":{"type":"authentication_error","code":"api_key_expired","message":"This API key has expired."}}',
  });
  assert.match(expiredMsg, /过期|401/);
  assert.doesNotMatch(expiredMsg, /backend_error:http_401/);
});

test('saveModelConnection, setDefaultModelConnection, and removeModelConnection preserve sourceRef and clean up credentials', () => {
  let state: {
    models: {
      schemaVersion: number;
      defaultProfileId: string | null;
      profiles: import('../electron/model_connection').ConnectedModelProfile[];
    };
  } = {
    models: {schemaVersion: 1, defaultProfileId: null, profiles: []},
  };
  const creds = new Map<string, string>();
  const stores = {
    settings: {
      load: () => structuredClone(state),
      save: (next: typeof state) => {
        state = structuredClone(next);
      },
    },
    credentials: {
      get: (ref: string) => creds.get(ref) ?? null,
      set: (ref: string, value: string) => {
        creds.set(ref, value);
      },
      delete: (ref: string) => {
        creds.delete(ref);
      },
    },
  };

  const first = saveModelConnection(
    {
      displayName: 'OpenCode Go',
      provider: 'opencode-go',
      baseUrl: 'https://opencode.ai/zen/go/v1',
      model: 'deepseek-v4.1-flash',
      apiMode: 'chat-completions',
      credential: 'oc_sk_key_1',
      sourceRef: 'opencode:opencode-go',
      sourceLabel: 'OpenCode',
      makeDefault: true,
    },
    stores,
  );
  assert.equal(first.profile.sourceRef, 'opencode:opencode-go');
  assert.equal(state.models.defaultProfileId, first.profile.id);

  const second = saveModelConnection(
    {
      displayName: 'DeepSeek',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiMode: 'chat-completions',
      credential: 'sk-ds-key-2',
      makeDefault: false,
    },
    stores,
  );
  assert.equal(state.models.profiles.length, 2);
  assert.equal(state.models.defaultProfileId, first.profile.id);

  const promoted = setDefaultModelConnection(second.profile.id, stores);
  assert.equal(promoted.settings.models.defaultProfileId, second.profile.id);

  const removed = removeModelConnection(second.profile.id, stores);
  assert.equal(removed.settings.models.profiles.length, 1);
  assert.equal(removed.settings.models.defaultProfileId, first.profile.id);
  assert.equal(creds.has(second.profile.credentialRef), false);
});

test('ModelConnections UI provides zero-threshold local discovery, one-click connect/sync, and rich presets', () => {
  const ui = fs.readFileSync(
    path.join(ROOT, 'electron/renderer/model_connections.ts'),
    'utf8',
  );
  assert.match(ui, /discoverLocalModels/, 'UI must auto-discover local agents/gateways');
  assert.match(ui, /quickConnectModel/, 'UI must support 1-click connect/sync');
  assert.match(ui, /data-model-quick-connect/, 'UI must render per-source 1-click button');
  assert.match(ui, /data-model-connect-all/, 'UI must provide Connect All zero-threshold action');
  assert.match(ui, /deepseek/, 'Presets must include DeepSeek');
  assert.match(ui, /openrouter/, 'Presets must include OpenRouter');
  assert.match(ui, /magpie/, 'Presets must include Magpie local gateway');
});

test('ElectronSettingsStore preserves sourceRef and sourceLabel across save and load', () => {
  const {ElectronSettingsStore} = require('../electron/settings_store') as typeof import('../electron/settings_store');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-settings-source-'));
  try {
    const store = new ElectronSettingsStore(path.join(tmpDir, 'fabric-settings.json'));
    const initial = store.load();
    store.save({
      ...initial,
      models: {
        schemaVersion: 1,
        defaultProfileId: 'legacy-default',
        profiles: [
          {
            schemaVersion: 1,
            id: 'legacy-default',
            displayName: 'OpenCode Go',
            provider: 'opencode.ai',
            baseUrl: 'https://opencode.ai/zen/go/v1',
            model: 'deepseek-v4.1-flash',
            apiMode: 'chat-completions',
            credentialRef: 'credential:model:legacy-default',
            enabled: true,
            sourceRef: 'opencode:opencode-go',
            sourceLabel: 'OpenCode',
            overrides: {audioInput: 'auto', toolCalls: 'auto'},
            resolved: {
              audioInput: 'unknown',
              toolCalls: 'unknown',
              source: 'legacy_migration',
              evidence: '',
              checkedAt: '',
            },
          },
        ],
      },
    });
    const reloaded = store.load();
    assert.equal(reloaded.models.profiles[0]?.sourceRef, 'opencode:opencode-go');
    assert.equal(reloaded.models.profiles[0]?.sourceLabel, 'OpenCode');
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});
