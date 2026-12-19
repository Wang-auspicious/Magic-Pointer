import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {open, readFile, writeFile, rename, unlink} from 'node:fs/promises';
import path from 'node:path';
import {
  asObject,
  runAgent,
  registerAgentTools,
  type AgentOptions,
  type AgentEvent,
  type Data,
  type PermissionMode,
} from './agent';
import {HookManager} from './hooks';
import {
  bootPlugins,
  extensionPaths,
  loadHarnessConfiguration,
  PromptSections,
  modelPlugins,
} from './agent_plugins';
import {registerCodingTools} from './agent_files';
import {registerDurableMemoryTools} from './agent_memory';
import {RuntimeActivitySink} from './agent_activity';
import {EventSession} from './session';
import {
  registerProjectKnowledgeTools,
  savedProjectContext,
} from './project_knowledge';
import {authorizeAccess, scopeFromEvents} from './context';
import {ToolRegistry} from './tools';
import {combineModelUsage, streamModel} from './model';
import {
  initialToolNames,
  registerToolResultReader,
  registerWebTools,
} from './agent_services';

const active = new Set(['starting', 'running', 'awaiting_user']);
const MAX_ACTIVE_AGENTS = 4;
const MAX_VISIBLE_STEPS = 80;
const MAX_TRACE_TEXT_CHARS = 1200;
const MAX_TRACE_RESULT_CHARS = 1600;
const MAX_PARENT_SUMMARY_CHARS = 1600;
const MAX_PARENT_SOURCES = 8;
const str = (value: unknown) => String(value ?? '');
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export function projectAgentTrajectory(
  previous: Data[],
  current: Data[],
  model: string | undefined,
): Data[] {
  const previousSeq = previous.reduce(
    (latest, row) => Math.max(latest, Number(row.seq) || 0),
    0,
  );
  const rows = current
    .filter(row => row.kind === 'message' || row.kind === 'tool')
    .slice(-MAX_VISIBLE_STEPS)
    .map(row => ({
      ...row,
      seq: previousSeq + Number(row.seq),
      model,
      ...(row.text !== undefined
        ? {
            text:
              row.kind === 'message'
                ? str(row.text).slice(-MAX_TRACE_TEXT_CHARS)
                : str(row.text).slice(0, MAX_TRACE_TEXT_CHARS),
          }
        : {}),
      ...(row.reasoning !== undefined
        ? {reasoning: str(row.reasoning).slice(-MAX_TRACE_TEXT_CHARS)}
        : {}),
      ...(row.result !== undefined
        ? {result: str(row.result).slice(0, MAX_TRACE_RESULT_CHARS)}
        : {}),
    }));
  return [...previous, ...rows].slice(-MAX_VISIBLE_STEPS);
}

function sourceUrls(text: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(/https?:\/\/[^\s<>()[\]]+/g)) {
    const raw = match[0].replace(/[.,;:!?]+$/, '');
    try {
      const url = new URL(raw);
      url.hash = '';
      const source = url.toString();
      if (!seen.has(source)) {
        seen.add(source);
        urls.push(source);
      }
    } catch {}
    if (urls.length >= MAX_PARENT_SOURCES) {
      break;
    }
  }
  return urls;
}

function compactParentNotice(
  id: string,
  status: string,
  summary: string,
  sources: string[],
  earlierSources: Set<string>,
): string {
  const concise = summary
    .replace(/https?:\/\/[^\s<>()[\]]+/g, '[source URL in saved result]')
    .slice(0, MAX_PARENT_SUMMARY_CHARS);
  const fresh = sources.filter(url => !earlierSources.has(url));
  const repeated = sources.length - fresh.length;
  return [
    `[Agent ${id} ${status}]`,
    concise,
    ...(fresh.length ? [`Sources: ${fresh.join(' · ')}`] : []),
    ...(repeated
      ? [`${repeated} source URL(s) already reported by another worker.`]
      : []),
    `Full result: AgentStatus(id="${id}", include_output=true).`,
  ].join('\n');
}

function agentSummary(status: Data): Data {
  const summary = str(status.summary);
  return {
    id: status.id,
    description: status.description,
    status: status.status,
    phase: status.phase,
    currentTool: status.currentTool,
    stepCount: status.stepCount,
    elapsedMs: status.elapsedMs,
    modelUsage: status.modelUsage,
    pendingInput: status.pendingInput,
    resumeRequired: status.resumeRequired,
    summary: summary.slice(0, 2400),
    outputTruncated: summary.length > 2400,
  };
}
const filename = (userDataDir: string, id: string, suffix = '.agent.json') => {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) {
    throw new Error('invalid_session_id');
  }
  return path.join(userDataDir, 'agent-sessions', id + suffix);
};
async function persist(file: string, value: Data): Promise<void> {
  const temp = `${file}.${process.pid}.pending`;
  await writeFile(temp, JSON.stringify(value), 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(temp, file);
      return;
    } catch (error) {
      if (
        !['EPERM', 'EBUSY'].includes(
          (error as NodeJS.ErrnoException).code ?? '',
        ) ||
        attempt >= 5
      ) {
        throw error;
      }
      await pause(20 * (attempt + 1));
    }
  }
}
export async function readAgentStatus(
  userDataDir: string,
  id: string,
): Promise<Data | null> {
  let value: Data;
  try {
    value = asObject(
      JSON.parse(await readFile(filename(userDataDir, id), 'utf8')),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
  if (active.has(str(value.status)) && value.pid) {
    try {
      process.kill(Number(value.pid), 0);
    } catch {
      const child = await EventSession.open(userDataDir, id, false);
      return {
        ...value,
        status: 'stopped',
        phase: 'stopped',
        pendingInput: child.pendingInput(),
        resumeRequired: true,
        summary:
          'Worker exited. Resume this Agent to continue from its journal.',
      };
    }
  }
  return value;
}
export async function listAgents(
  userDataDir: string,
  parent: EventSession,
): Promise<Data[]> {
  await parent.refresh();
  const ids = [
    ...new Set(
      parent.events
        .filter(event => event.type === 'subagent/created')
        .map(event => str(event.data.childSessionId)),
    ),
  ];
  return (
    await Promise.all(ids.map(id => readAgentStatus(userDataDir, id)))
  ).filter((value): value is Data => !!value);
}
async function ownedChild(
  userDataDir: string,
  parentId: string,
  childId: string,
): Promise<EventSession> {
  const child = await EventSession.open(userDataDir, childId, false);
  if (!parentId || child.events[0]?.data.parentSessionId !== parentId) {
    throw new Error('subagent_parent_mismatch');
  }
  return child;
}

function inheritedGrants(
  parent: EventSession,
  base: readonly string[] | undefined,
): string[] {
  const inherited = [...(base ?? [])];
  for (const event of parent.events) {
    if (
      event.type === 'user_input/answered' &&
      asObject(event.data.response).decision === 'grant'
    ) {
      const input = asObject(event.data.pendingInput);
      if (input.kind === 'permission') {
        inherited.push(
          input.prefix
            ? `${input.tool}(${input.prefix})`
            : str(input.tool),
        );
      }
    }
  }
  return inherited;
}
export async function respondToAgent(
  userDataDir: string,
  parentId: string,
  childId: string,
  requestId: string,
  response: Data,
): Promise<Data> {
  const child = await ownedChild(userDataDir, parentId, childId);
  const status = await readAgentStatus(userDataDir, childId);
  const previous = child.events.find(
    event =>
      event.type === 'user_input/answered' &&
      event.data.requestId === requestId,
  );
  const resumeRequired = status?.status === 'stopped';
  if (
    !status ||
    (!active.has(str(status.status)) &&
      !(
        resumeRequired &&
        (previous || child.pendingInput()?.requestId === requestId)
      ))
  ) {
    throw new Error('subagent_not_running');
  }
  if (previous) {
    if (JSON.stringify(previous.data.response) !== JSON.stringify(response)) {
      throw new Error('input_already_answered_differently');
    }
  } else {
    await child.answer(requestId, response);
  }
  return {
    ok: true,
    accepted: true,
    sessionId: childId,
    ...(resumeRequired ? {resumeRequired: true} : {}),
  };
}
export async function stopAgent(
  userDataDir: string,
  parentId: string,
  childId: string,
): Promise<Data> {
  let child: EventSession;
  try {
    child = await ownedChild(userDataDir, parentId, childId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
    // The child session file does not exist yet: the agent sits between the
    // parent's subagent/created event and its first persist, and only the
    // stop flag can reach it there.
    await writeFile(filename(userDataDir, childId, '.agent.stop'), 'stop');
    return {ok: true, sessionId: childId};
  }
  const status = await readAgentStatus(userDataDir, childId);
  if (!status) {
    await writeFile(filename(userDataDir, childId, '.agent.stop'), 'stop');
    return {ok: true, sessionId: childId};
  }
  if (!active.has(str(status.status))) {
    throw new Error('subagent_not_running');
  }
  await writeFile(filename(userDataDir, childId, '.agent.stop'), 'stop');
  if (status.status === 'awaiting_user') {
    await child.cancelPermissions();
  }
  await child.requestCancel('User stopped this subagent');
  return {ok: true, sessionId: childId};
}
export async function steerAgent(
  userDataDir: string,
  parentId: string,
  childId: string,
  instruction: string,
): Promise<Data> {
  const child = await ownedChild(userDataDir, parentId, childId);
  const status = await readAgentStatus(userDataDir, childId);
  if (!status || !active.has(str(status.status))) {
    throw new Error('subagent_not_running');
  }
  if (
    !instruction.trim() ||
    instruction.length > 12000 ||
    child.pendingInbox('next-step').length >= 100
  ) {
    throw new Error('invalid_subagent_steer');
  }
  const event = await child.enqueue(instruction, 'next-step');
  await child.cancelPermissions();
  return {
    ok: true,
    accepted: true,
    sessionId: childId,
    messageId: event.data.messageId,
  };
}

export interface BackgroundPayload {
  root: string;
  userDataDir: string;
  workspace: string;
  additionalFolders?: string[];
  projectContext?: AgentOptions['projectContext'];
  sessionId: string;
  parentId: string;
  instruction: string;
  readonly: boolean;
  permissionMode: PermissionMode;
  parentCallId: string;
  config?: AgentOptions['config'];
  allowedTools?: string[];
  deniedTools?: string[];
  maxTokens?: number;
  contextTokens?: number;
}
async function launch(payload: BackgroundPayload): Promise<Data> {
  const previous = await readAgentStatus(
    payload.userDataDir,
    payload.sessionId,
  );
  if (previous && active.has(str(previous.status))) {
    throw new Error('subagent_already_running');
  }
  await unlink(
    filename(payload.userDataDir, payload.sessionId, '.agent.stop'),
  ).catch(() => {});
  const meta: Data = {
    id: payload.sessionId,
    parentSessionId: payload.parentId,
    parentCallId: payload.parentCallId,
    description: payload.instruction || previous?.description || '',
    readonly: payload.readonly,
    status: 'starting',
    phase: 'starting',
    background: true,
    stepCount: Number(previous?.stepCount) || 0,
    steps: [],
    trajectory: Array.isArray(previous?.trajectory)
      ? previous.trajectory.slice(-MAX_VISIBLE_STEPS)
      : [],
    currentTool: '',
    startedAt: Date.now(),
    model: payload.config?.model,
    effort: payload.config?.effort,
    modelUsage: previous?.modelUsage,
  };
  const errorLog = await open(
    filename(payload.userDataDir, payload.sessionId, '.agent.stderr.log'),
    'a',
  );
  let worker: ReturnType<typeof spawn>;
  try {
    worker = spawn(
      process.execPath,
      [path.join(__dirname, 'agent_worker.js'), 'agent'],
      {
        detached: true,
        windowsHide: true,
        stdio: ['pipe', 'ignore', errorLog.fd],
        env: {...process.env, ELECTRON_RUN_AS_NODE: '1'},
      },
    );
    await new Promise<void>((resolve, reject) => {
      worker.once('spawn', resolve);
      worker.once('error', reject);
    });
  } finally {
    await errorLog.close();
  }
  meta.pid = worker.pid;
  await persist(filename(payload.userDataDir, payload.sessionId), meta);
  worker.stdin!.end(JSON.stringify(payload));
  worker.unref();
  return {...meta, status: 'running'};
}

/**
 * Run one subagent to completion inside this process on the same runner the
 * spawned worker uses. Caller picks the child session id; bookkeeping (child
 * session, subagent events, status file) mirrors the Agent tool so the step
 * stays visible through AgentStatus and the parent inbox.
 */
export async function runSubagentInline(
  payload: BackgroundPayload,
): Promise<Data> {
  const {userDataDir, sessionId} = payload;
  const previous = await readAgentStatus(userDataDir, sessionId);
  if (previous && active.has(str(previous.status))) {
    throw new Error('subagent_already_running');
  }
  if (previous) {
    // Only a finished run's flag can be stale; one written for the run this
    // call is about to start must survive until the post-persist check.
    await unlink(
      filename(userDataDir, sessionId, '.agent.stop'),
    ).catch(() => {});
  }
  const parent = await EventSession.open(userDataDir, payload.parentId, false);
  const child = await EventSession.open(
    userDataDir,
    sessionId,
    true,
    payload.parentId,
  );
  if (!child.events.some(event => event.type === 'subagent/configured')) {
    await child.append('subagent/configured', {
      task: payload.instruction,
      readonly: payload.readonly,
    });
    await parent.append('subagent/created', {
      childSessionId: sessionId,
      task: payload.instruction,
      readonly: payload.readonly,
    });
  }
  await persist(filename(userDataDir, sessionId), {
    id: sessionId,
    parentSessionId: payload.parentId,
    parentCallId: payload.parentCallId,
    description: payload.instruction,
    readonly: payload.readonly,
    status: 'starting',
    phase: 'starting',
    background: true,
    stepCount: 0,
    steps: [],
    trajectory: [],
    currentTool: '',
    startedAt: Date.now(),
    model: payload.config?.model,
    effort: payload.config?.effort,
  });
  if (
    await readFile(filename(userDataDir, sessionId, '.agent.stop')).then(
      () => true,
      () => false,
    )
  ) {
    // A stop request landed between the stale-flag cleanup above and this
    // persist; honor it instead of running the agent.
    await persist(filename(userDataDir, sessionId), {
      id: sessionId,
      parentSessionId: payload.parentId,
      status: 'user_interrupt',
      phase: 'user_interrupt',
      summary: 'Stopped before the subagent started.',
      completedAt: Date.now(),
    });
    return {
      status: 'user_interrupt',
      summary: 'Stopped before the subagent started.',
    };
  }
  await runBackgroundAgent({
    ...payload,
    allowedTools: inheritedGrants(parent, payload.allowedTools),
  });
  return (await readAgentStatus(userDataDir, sessionId))!;
}

export function registerSubagentTools(
  registry: ToolRegistry,
  options: Pick<
    AgentOptions,
    | 'root'
    | 'userDataDir'
    | 'workspace'
    | 'additionalFolders'
    | 'projectContext'
    | 'session'
    | 'config'
    | 'permissionMode'
    | 'allowedTools'
    | 'deniedTools'
    | 'maxTokens'
    | 'contextTokens'
    | 'onEvent'
  >,
): void {
  const {session: parent, userDataDir} = options;
  let launching: Promise<unknown> = Promise.resolve();
  registry.register({
    name: 'Agent',
    description:
      'Delegate one independent task with a concrete deliverable and only the context it needs. For web research, divide workers by distinct entities or domains; ask each for verified entity identity, conclusion, source URL and a brief source excerpt, not a keyword match alone. Use separate file ownership for parallel edits. Up to four children run at once; identical active tasks are reused. readonly=true limits reads. Completion arrives as a compact parent inbox notice; inspect full output with AgentStatus(include_output=true), and use AgentWait instead of model polling. Resume an existing child for follow-up work.',
    input_schema: {
      type: 'object',
      properties: {
        task: {type: 'string'},
        context: {type: 'string'},
        resume_id: {type: 'string'},
        run_in_background: {type: 'boolean'},
        readonly: {type: 'boolean'},
        effort: {
          type: 'string',
          enum: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
        },
      },
      required: ['task'],
    },
    effect: 'reversible_write',
    effect_for: args => (args.readonly ? 'read' : 'reversible_write'),
    is_concurrency_safe_for: args => args.readonly === true,
    timeout_ms: 3600000,
    used_backend: 'subagent_loop',
    execute: async (args, context) => {
      const workspace = options.workspace || '';
      const start = launching.then(async () => {
        context.signal.throwIfAborted();
        const id = str(args.resume_id || `agent-${randomUUID()}`);
        const instruction = [str(args.task), str(args.context)]
          .filter(Boolean)
          .join('\n\n');
        const children = await listAgents(userDataDir, parent);
        const running = children.filter(child => active.has(str(child.status)));
        const duplicate =
          !args.resume_id &&
          running.find(
            child =>
              child.description === instruction &&
              child.readonly === (args.readonly === true) &&
              child.model === options.config?.model &&
              child.effort === (args.effort || options.config?.effort),
          );
        if (duplicate) {
          return {...duplicate, reused: true};
        }
        if (running.length >= MAX_ACTIVE_AGENTS) {
          return {
            status: 'capacity_reached',
            maxActive: MAX_ACTIVE_AGENTS,
            tasks: running.map(agentSummary),
            message:
              'Use AgentWait for a child to finish, then delegate the remaining task. No additional worker was started.',
          };
        }
        const child = args.resume_id
          ? await ownedChild(userDataDir, parent.id, id)
          : await EventSession.open(userDataDir, id, true, parent.id);
        const saved = child.events.find(
          event => event.type === 'subagent/configured',
        )?.data;
        const readonly = saved?.readonly === true || args.readonly === true;
        if (!saved) {
          await child.append('subagent/configured', {
            task: instruction,
            readonly,
            effort: args.effort ?? options.config?.effort,
          });
          await parent.append('subagent/created', {
            childSessionId: id,
            task: instruction,
            readonly,
          });
        }
        const inherited = inheritedGrants(parent, options.allowedTools);
        const payload: BackgroundPayload = {
          root: options.root,
          userDataDir,
          workspace,
          additionalFolders: options.additionalFolders,
          projectContext: options.projectContext,
          sessionId: id,
          parentId: parent.id,
          instruction,
          readonly,
          permissionMode: (parent.permissionMode(
            options.permissionMode ?? 'default',
          ) === 'plan'
            ? 'plan'
            : parent.permissionMode(
                options.permissionMode ?? 'default',
              )) as PermissionMode,
          parentCallId: context.tool_call_id,
          config: options.config
            ? {
                ...options.config,
                effort: str(
                  args.effort || saved?.effort || options.config.effort,
                ),
              }
            : undefined,
          allowedTools: inherited,
          deniedTools: options.deniedTools,
          maxTokens: options.maxTokens,
          contextTokens: options.contextTokens,
        };
        return launch(payload);
      });
      launching = start.catch(() => {});
      const started = await start;
      if (started.status === 'capacity_reached') {
        return started;
      }
      const id = str(started.id);
      options.onEvent?.({kind: 'subagent_progress', payload: started});
      if (args.run_in_background || started.reused) {
        return {
          ...agentSummary(started),
          reused: started.reused === true,
          message:
            'Running independently. Completion arrives in the task inbox.',
        };
      }
      for (;;) {
        if (context.signal.aborted) {
          await stopAgent(userDataDir, parent.id, id);
          context.signal.throwIfAborted();
        }
        await pause(250);
        const status = (await readAgentStatus(userDataDir, id))!;
        options.onEvent?.({kind: 'subagent_progress', payload: status});
        if (
          status.status === 'awaiting_user' ||
          !active.has(str(status.status))
        ) {
          return agentSummary(status);
        }
      }
    },
  });
  registry.register({
    name: 'AgentStatus',
    description:
      'Read concise actual child progress and reported token usage. Set id and include_output=true to inspect the complete saved result and recent tool details. Completion is delivered automatically; use AgentWait when waiting.',
    input_schema: {
      type: 'object',
      properties: {id: {type: 'string'}, include_output: {type: 'boolean'}},
      required: [],
    },
    effect: 'read',
    is_concurrency_safe: true,
    execute: async args => {
      const children = await listAgents(userDataDir, parent);
      if (!args.id) {
        return {
          tasks: children.map(agentSummary),
          maxActive: MAX_ACTIVE_AGENTS,
        };
      }
      const child = children.find(item => item.id === args.id);
      return child
        ? args.include_output === true
          ? child
          : agentSummary(child)
        : {error: 'unknown_subagent'};
    },
    used_backend: 'subagent_session',
  });
  registry.register({
    name: 'AgentWait',
    description:
      'Wait locally for a child to finish or need approval, without model polling. Returns early for a parent instruction or cancellation. timeout_ms is at most 60000.',
    input_schema: {
      type: 'object',
      properties: {
        id: {type: 'string'},
        timeout_ms: {type: 'integer', minimum: 1, maximum: 60000},
      },
      required: [],
    },
    effect: 'read',
    is_concurrency_safe: true,
    timeout_ms: 65000,
    used_backend: 'subagent_session',
    execute: async (args, context) => {
      const deadline =
        Date.now() +
        Math.min(60000, Math.max(1, Number(args.timeout_ms) || 60000));
      const initial = (await listAgents(userDataDir, parent)).filter(
        child => !args.id || child.id === args.id,
      );
      const waiting = new Set(
        initial
          .filter(child => active.has(str(child.status)))
          .map(child => child.id),
      );
      if (!waiting.size) {
        return {tasks: initial.map(agentSummary)};
      }
      for (;;) {
        context.signal.throwIfAborted();
        const children = (await listAgents(userDataDir, parent)).filter(child =>
          waiting.has(child.id),
        );
        const ready = children.filter(
          child =>
            child.status === 'awaiting_user' || !active.has(str(child.status)),
        );
        if (ready.length) {
          return {tasks: ready.map(agentSummary)};
        }
        if (parent.pendingInbox('next-step').length) {
          return {interrupted: true, tasks: children.map(agentSummary)};
        }
        if (Date.now() >= deadline) {
          return {timedOut: true, tasks: children.map(agentSummary)};
        }
        await pause(Math.min(500, deadline - Date.now()));
      }
    },
  });
  registry.register({
    name: 'AgentSteer',
    description:
      'Correct a running child Agent. The instruction enters its durable next-step inbox before its next write.',
    input_schema: {
      type: 'object',
      properties: {id: {type: 'string'}, instruction: {type: 'string'}},
      required: ['id', 'instruction'],
    },
    effect: 'read',
    is_concurrency_safe: true,
    execute: args =>
      steerAgent(userDataDir, parent.id, str(args.id), str(args.instruction)),
    used_backend: 'subagent_session',
  });
  registry.register({
    name: 'AgentStop',
    description:
      'Stop an independent child Agent and preserve completed work and resumable history.',
    input_schema: {
      type: 'object',
      properties: {id: {type: 'string'}},
      required: ['id'],
    },
    effect: 'read',
    is_concurrency_safe: true,
    execute: args => stopAgent(userDataDir, parent.id, str(args.id)),
    used_backend: 'subagent_session',
  });
}

export async function runBackgroundAgent(
  payload: BackgroundPayload,
): Promise<void> {
  const {userDataDir, sessionId} = payload;
  const session = await ownedChild(userDataDir, payload.parentId, sessionId);
  const parent = await EventSession.open(userDataDir, payload.parentId, false);
  const projectContext =
    payload.projectContext === undefined
      ? savedProjectContext(parent)
      : payload.projectContext;
  let state = (await readAgentStatus(userDataDir, sessionId))!;
  const previousTrajectory = Array.isArray(state.trajectory)
    ? state.trajectory.map(asObject)
    : [];
  const activity = new RuntimeActivitySink(() => {});
  let pendingWrite = Promise.resolve();
  let lastPublish = 0;
  const started = Number(state.startedAt);
  const steps: Data[] = [];
  let stepCount = Number(state.stepCount) || 0;
  let usageBeforeRun = asObject(state.modelUsage);
  const publish = (patch: Data) => {
    state = {
      ...state,
      ...patch,
      elapsedMs: Date.now() - started,
      steps: structuredClone(steps),
      trajectory: projectAgentTrajectory(
        previousTrajectory,
        activity.trajectory,
        payload.config?.model ||
          (typeof state.model === 'string' ? state.model : undefined),
      ),
      stepCount,
    };
    const snapshot = state;
    pendingWrite = pendingWrite.then(() =>
      persist(filename(userDataDir, sessionId), snapshot),
    );
    lastPublish = Date.now();
  };
  const onEvent = (event: AgentEvent) => {
    activity.onEvent(event);
    if (event.kind === 'turn_started') {
      publish({
        status: 'running',
        phase: 'thinking',
        turn: event.turn,
        reasoning: '',
        answer: '',
      });
    } else if (
      event.kind === 'model_chunk' ||
      event.kind === 'reasoning_chunk'
    ) {
      const key = event.kind === 'model_chunk' ? 'answer' : 'reasoning';
      state[key] = (str(state[key]) + str(event.text)).slice(-6000);
      if (Date.now() - lastPublish >= 120) {
        publish({phase: key === 'answer' ? 'writing' : 'thinking'});
      }
    } else if (event.kind === 'model_usage') {
      const usage = asObject(event.usage);
      if (typeof usage.turnsReported === 'number') {
        publish({modelUsage: combineModelUsage(usageBeforeRun, usage)});
      }
    } else if (event.kind === 'tool_call_started') {
      steps.push({
        index: ++stepCount,
        callId: event.id,
        tool: event.name,
        status: 'running',
        input: event.arguments,
      });
      if (steps.length > MAX_VISIBLE_STEPS) {
        steps.splice(0, steps.length - MAX_VISIBLE_STEPS);
      }
      publish({phase: 'tool', currentTool: event.name});
    } else if (event.kind === 'tool_call_finished') {
      const result = asObject(event.result);
      const step = steps.find(item => item.callId === result.tool_call_id);
      if (step) {
        Object.assign(step, {
          status: result.is_error ? 'failed' : 'completed',
          output: str(result.value).slice(-6000),
          usedBackend: result.used_backend,
          latencyMs: result.latency_ms,
        });
      }
      publish({phase: 'thinking', currentTool: ''});
    }
  };
  let instruction = payload.instruction;
  try {
    for (;;) {
      usageBeforeRun = asObject(state.modelUsage);
      const controller = new AbortController();
      const poll = setInterval(() => {
        readFile(filename(userDataDir, sessionId, '.agent.stop'))
          .then(() => controller.abort(new Error('Subagent stopped')))
          .catch(() => {});
      }, 300);
      let result;
      try {
        const registry = new ToolRegistry();
        const hooks = new HookManager();
        const prompt = new PromptSections();
        const paths = extensionPaths(userDataDir);
        await registerProjectKnowledgeTools(registry, session, projectContext);
        const builtins = [
          ...modelPlugins(streamModel),
          {
            name: 'coding-tools',
            apply: (ctx: import('./agent_plugins').PluginContext) => {
              if (payload.workspace) {
                registerCodingTools(
                  ctx.get('tools'),
                  payload.workspace,
                  session,
                  payload.additionalFolders,
                );
              }
            },
          },
          {
            name: 'tool-result-reader',
            apply: (ctx: import('./agent_plugins').PluginContext) =>
              registerToolResultReader(ctx.get('tools'), session),
          },
          {
            name: 'saved-memory',
            apply: (ctx: import('./agent_plugins').PluginContext) =>
              registerDurableMemoryTools(ctx.get('tools'), {
                userDataDir,
                workspace: payload.workspace,
              }),
          },
          {
            name: 'web-tools',
            apply: (ctx: import('./agent_plugins').PluginContext) =>
              registerWebTools(ctx.get('tools')),
          },
          {
            name: 'harness-tools',
            apply: (ctx: import('./agent_plugins').PluginContext) =>
              registerAgentTools(ctx.get('tools'), session),
          },
        ];
        const plugins = await bootPlugins({
          directory: paths.plugins,
          ...(await loadHarnessConfiguration(paths.patch)),
          builtins,
          rows: builtins.map(plugin => ({
            id: plugin.name,
            plugin: plugin.name,
          })),
          core: {tools: registry, hooks, prompt, session, runtime: payload},
        });
        try {
          for (const name of ['AskUser', 'EnterPlanMode', 'ExitPlanMode']) {
            registry.unregister(name);
          }
          if (payload.readonly) {
            for (const name of ['Write', 'Edit', 'Patch', 'Rewind', 'Bash']) {
              registry.unregister(name);
            }
          }
          registry.setInitialTools(
            initialToolNames({
              workspace: payload.workspace,
              permissionMode: payload.permissionMode,
            }),
          );
          const common: AgentOptions = {
            ...payload,
            projectContext,
            parentSessionId: payload.parentId,
            authorizeAccess: request =>
              authorizeAccess(
                scopeFromEvents(session.events, session.id),
                request,
              ),
            session,
            registry,
            hooks,
            requestContext: request => plugins.modules.requestContext(request),
            model: request =>
              plugins.context.get<AgentOptions['model']>('model_client')(
                request,
              ),
            instruction,
            signal: controller.signal,
            onEvent,
            allowedEffects: payload.readonly
              ? ['read']
              : ['read', 'reversible_write', 'local_irreversible'],
            system:
              'You are a Learning harness subagent. Complete the assigned task independently in the workspace. Read before editing, verify actual results, and return a concise factual report with paths and remaining limitations. For web research, verify each target entity against source content, then report the conclusion, URL and a brief evidence excerpt; avoid duplicate entities and sources. Never claim work or checks you did not perform.',
          };
          common.system += '\n\n' + (await prompt.build(common));
          result = await runAgent(common);
        } finally {
          await registry.close();
          await plugins.close();
        }
      } finally {
        clearInterval(poll);
      }
      const receiptStatus = str(result.receipt.status);
      const status =
        result.reason === 'completed' && receiptStatus === 'unverified'
          ? 'needs_verification'
          : result.reason === 'completed' && receiptStatus === 'partial'
            ? 'partial'
            : result.reason;
      const summary =
        status === result.reason
          ? result.message
          : `${result.message}\nTask remains ${status}; inspect the saved receipt before continuing.`;
      publish({
        status,
        phase: status,
        summary,
        receiptStatus,
        modelUsage: combineModelUsage(usageBeforeRun, result.model_usage),
        pendingInput: result.pending_input,
        completedAt: Date.now(),
      });
      await pendingWrite;
      if (result.reason !== 'awaiting_user') {
        const sources = sourceUrls(summary);
        const finished = await parent.append('subagent/finished', {
          childSessionId: sessionId,
          status,
          receiptStatus,
          summary,
          sources,
        });
        await parent.refresh();
        const earlierSources = new Set(
          parent.events
            .filter(
              event =>
                event.type === 'subagent/finished' && event.seq < finished.seq,
            )
            .flatMap(event =>
              Array.isArray(event.data.sources)
                ? event.data.sources.filter(
                    (value): value is string => typeof value === 'string',
                  )
                : sourceUrls(str(event.data.summary)),
            ),
        );
        await parent.enqueue(
          compactParentNotice(
            sessionId,
            status,
            summary,
            sources,
            earlierSources,
          ),
          'next-step',
          undefined,
          `agent-result-${sessionId}-${session.events.length}`,
        );
        break;
      }
      await parent.enqueue(
        `[Agent ${sessionId} awaiting user approval] ${result.pending_input?.question ?? ''}`,
        'next-step',
        undefined,
        `agent-approval-${sessionId}-${result.pending_input?.requestId}`,
      );
      while (true) {
        if (
          await readFile(filename(userDataDir, sessionId, '.agent.stop'))
            .then(() => true)
            .catch(() => false)
        ) {
          const summary =
            'User stopped this Agent while it was waiting for input.';
          await session.cancelPermissions();
          publish({
            status: 'user_interrupt',
            phase: 'user_interrupt',
            summary,
            pendingInput: null,
            completedAt: Date.now(),
          });
          await pendingWrite;
          await parent.append('subagent/finished', {
            childSessionId: sessionId,
            status: 'user_interrupt',
            summary,
          });
          await parent.enqueue(
            `[Agent ${sessionId} user_interrupt]\n${summary}`,
            'next-step',
            undefined,
            `agent-result-${sessionId}-${session.events.length}`,
          );
          return;
        }
        await pause(300);
        await session.refresh();
        if (
          !session.pendingInput() &&
          !(await readFile(filename(userDataDir, sessionId, '.agent.stop'))
            .then(() => true)
            .catch(() => false))
        ) {
          break;
        }
      }
      instruction = '';
      publish({status: 'running', phase: 'thinking', pendingInput: null});
    }
  } catch (error) {
    const summary = error instanceof Error ? error.message : String(error);
    publish({
      status: 'failed',
      phase: 'failed',
      summary,
      pendingInput: null,
      completedAt: Date.now(),
    });
    await pendingWrite;
    await parent.append('subagent/finished', {
      childSessionId: sessionId,
      status: 'failed',
      summary,
    });
    await parent.enqueue(
      `[Agent ${sessionId} failed]\n${summary}`,
      'next-step',
    );
  } finally {
    await pendingWrite;
  }
}
