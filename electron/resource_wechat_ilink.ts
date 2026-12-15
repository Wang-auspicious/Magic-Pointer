import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {EventEmitter, once} from 'node:events';
import {tmpdir} from 'node:os';
import {basename, extname, join} from 'node:path';
import {atomicWriteFileSync} from './atomic_write';
import type {CollectedResource} from './resource_collection_contract';
import type {ResourceCollectionService} from './resource_collection_service';
import {parseSharedLinks} from './resource_post';
import {
  ILINK_CDN_BASE_URL,
  ILINK_DEFAULT_BASE_URL,
  ILINK_DEFAULT_BOT_TYPE,
  ILINK_STALE_TOKEN_ERRCODE,
  IlinkSendRejected,
  MessageItemType,
  MessageType,
  WeixinIlinkClient,
  detectMediaExtension,
  type MessageItem,
  type WeixinMessage,
} from './wechat_ilink_client';
import {renderQrSvgDataUrl} from './wechat_qr_svg';

export const WECHAT_ILINK_ACCOUNT_ID = 'wechat-1';
const WECHAT_CREDENTIAL_REF = 'resources.wechat.ilink:wechat-1';
const STATE_FILENAME = 'wechat-ilink-state.json';
const MAX_RECENT_MSG_IDS = 500;
const MAX_QR_REFRESH = 3;

export type WechatIlinkStatus =
  | 'disconnected'
  | 'qr_ready'
  | 'scaned'
  | 'connected'
  | 'auth_required'
  | 'error';

export interface WechatIlinkStatusSnapshot {
  accountId: typeof WECHAT_ILINK_ACCOUNT_ID;
  status: WechatIlinkStatus;
  connected: boolean;
  ilinkBotId: string;
  ilinkUserId: string;
  qrCodeDataUrl?: string;
  qrCodeUrl?: string;
  qrStatusMessage?: string;
  lastEventAt: number;
  lastInboundAt: number;
  ingestedCount: number;
  error: string;
}

interface WechatIlinkPersistedState {
  pending: PendingTurn[];
  failed: PendingTurn[];
  accountId: typeof WECHAT_ILINK_ACCOUNT_ID;
  connected: boolean;
  ilinkBotId: string;
  ilinkUserId: string;
  baseUrl: string;
  cdnBaseUrl: string;
  getUpdatesBuf: string;
  recentMsgIds: string[];
  contextTokens: Record<string, string>;
  lastEventAt: number;
  lastInboundAt: number;
  ingestedCount: number;
  status: WechatIlinkStatus;
  error: string;
}

interface PendingTurn {
  collected?: boolean;
  msg: WeixinMessage;
  resourceIds: string[];
  nextItem: number;
  receipts: string[];
  reply?: string;
  sending?: boolean;
  attempts: number;
  error?: string;
}

class UndeliverableTurn extends Error {}

export interface WechatIlinkTurn {
  archived: boolean;
  botId: string;
  userId: string;
  messageId: string;
  text: string;
  quotedText?: string;
  resourceIds: string[];
  signal: AbortSignal;
}

export interface WechatIlinkCredentialStore {
  get(ref: string): string | null;
  set(ref: string, value: string): unknown;
  delete(ref: string): unknown;
}

export interface WechatIlinkServiceOptions {
  replyToTurn?: (input: WechatIlinkTurn) => Promise<string>;
  folder: string;
  credentials: WechatIlinkCredentialStore;
  stash: () => {baseDir: string};
  resources: () => ResourceCollectionService;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
  onIngested?: (entry: CollectedResource) => void;
  qrPollIntervalMs?: number;
  monitorRetryDelayMs?: number;
  longPollTimeoutMs?: number;
}

function defaultPersistedState(): WechatIlinkPersistedState {
  return {
    pending: [],
    failed: [],
    accountId: WECHAT_ILINK_ACCOUNT_ID,
    connected: false,
    ilinkBotId: '',
    ilinkUserId: '',
    baseUrl: ILINK_DEFAULT_BASE_URL,
    cdnBaseUrl: ILINK_CDN_BASE_URL,
    getUpdatesBuf: '',
    recentMsgIds: [],
    contextTokens: {},
    lastEventAt: 0,
    lastInboundAt: 0,
    ingestedCount: 0,
    status: 'disconnected',
    error: '',
  };
}

function sanitizeFilename(rawName: string | undefined, fallback: string): string {
  const cleaned = [...basename(String(rawName || '').trim())]
    .map(ch => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
    .join('');
  return cleaned || fallback;
}

function messageIdOf(msg: WeixinMessage): string {
  if (msg.message_id && String(msg.message_id).trim()) {
    return String(msg.message_id).trim();
  }
  for (const item of msg.item_list || []) {
    if (item.msg_id && String(item.msg_id).trim()) {
      return String(item.msg_id).trim();
    }
  }
  if (msg.client_id && String(msg.client_id).trim()) {
    return String(msg.client_id).trim();
  }
  return `${msg.from_user_id || 'u'}:${msg.create_time_ms || 0}:${msg.seq || 0}`;
}

function extractTextAndQuote(items: MessageItem[] = []): {
  text: string;
  quoteText: string;
} {
  const parts: string[] = [];
  const quotes: string[] = [];
  for (const item of items) {
    if (item.type === MessageItemType.TEXT && item.text_item?.text) {
      parts.push(String(item.text_item.text).trim());
    }
    if (item.ref_msg) {
      const refTitle = String(item.ref_msg.title || '').trim();
      const refBody = item.ref_msg.message_item?.text_item?.text
        ? String(item.ref_msg.message_item.text_item.text).trim()
        : '';
      const combined = [refTitle, refBody].filter(Boolean).join('\n');
      if (combined) {
        quotes.push(combined);
      }
    }
  }
  return {
    text: parts.filter(Boolean).join('\n\n'),
    quoteText: quotes.filter(Boolean).join('\n'),
  };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, {once: true});
    (timer as {unref?: () => void}).unref?.();
  });
}

function unquotedText(text: string): string {
  return text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|‘[^’]*’|"[^"\n]*"|^\s*>[^\n]*/gmu, ' ');
}

function requestsChatOnly(instruction: string): boolean {
  const text = unquotedText(instruction).replace(/[^\S\n]+/g, '');
  return /只(?:聊(?:天)?|问问)[，,、]?(?:不|别)(?:收藏|保存|入库)/u.test(text) ||
    /(?:^|[，,。.!！?？；;\n])(?:(?:这|该)(?:一)?(?:条|段|次|张|篇|份|个)?(?:消息|信息|语音|内容|图片|截图|文章|文件|链接)?)?(?:请|还是)?(?:不要|不用|无需|不需要|别|不)(?:再|自动|帮我|给我)?(?:收藏|保存|入库|收起来|收进)/u.test(text);
}

function requestsVoiceNote(instruction: string): boolean {
  const sentences = unquotedText(instruction).split(/[。.!！?？；;\n]+/u);
  const opening = /^(?:(?:对了|那个|嗯|好)[，,\s]+)*/u;
  const subject = /^(?:这(?:一)?(?:条|段|个)?(?:语音|消息|笔记|想法|内容)?)[，,\s]*/u;
  const request = /^(?:只(?:要|需)?)?(?:你)?(?:可以|能不能|麻烦你|请你?)?(?:帮我|给我|替我|我想)?/u;
  const object = /^(?:把|将)(?:这(?:一)?(?:条|段|个)?(?:语音|消息|笔记|想法|内容)?)[，,\s]*/u;
  const save = /^(?:收藏|保存|存下来|收起来|收进(?:去|资源库|收藏夹|MP)|记一下|记录(?:一下|下来)|记下来|留个笔记)/iu;
  const discussion = /^(?:的|怎么|如何|为什么)|(?:是什么意思|是什么功能|怎么回事)/u;
  return sentences.some(sentence => {
    const clause = sentence.trim().replace(opening, '').replace(subject, '').replace(request, '').replace(object, '');
    const command = clause.match(save)?.[0];
    return command !== undefined && !discussion.test(clause.slice(command.length).trimStart());
  });
}

export class WechatIlinkService {
  private readonly statePath: string;
  private readonly client: WeixinIlinkClient;
  private readonly log: (message: string) => void;
  private state: WechatIlinkPersistedState;
  private qrCodeDataUrl = '';
  private qrCodeUrl = '';
  private qrStatusMessage = '';
  private qrPollController: AbortController | null = null;
  private monitorController: AbortController | null = null;
  private monitorPromise: Promise<void> | null = null;
  private readonly queueEvents = new EventEmitter();
  private stopped = false;

  constructor(private readonly options: WechatIlinkServiceOptions) {
    this.statePath = join(options.folder, STATE_FILENAME);
    this.client = new WeixinIlinkClient({
      fetchImpl: options.fetchImpl,
    });
    this.log = options.log || (() => {});
    this.state = this.loadState();
  }

  private loadState(): WechatIlinkPersistedState {
    const defaults = defaultPersistedState();
    if (!existsSync(this.statePath)) {
      return defaults;
    }
    try {
      const raw = JSON.parse(
        readFileSync(this.statePath, 'utf8'),
      ) as Partial<WechatIlinkPersistedState>;
      const persisted: WechatIlinkPersistedState = {
        ...defaults,
        ...raw,
        accountId: WECHAT_ILINK_ACCOUNT_ID,
        recentMsgIds: Array.isArray(raw.recentMsgIds)
          ? raw.recentMsgIds.filter(id => typeof id === 'string').slice(-MAX_RECENT_MSG_IDS)
          : [],
        contextTokens:
          raw.contextTokens && typeof raw.contextTokens === 'object'
            ? raw.contextTokens
            : {},
      };
      if (persisted.status === 'qr_ready' || persisted.status === 'scaned') {
        persisted.status = persisted.connected ? 'connected' : 'disconnected';
      }
      return persisted;
    } catch {
      return defaults;
    }
  }

  private saveState(): void {
    mkdirSync(this.options.folder, {recursive: true});
    atomicWriteFileSync(this.statePath, JSON.stringify(this.state, null, 2));
  }

  private readToken(): string {
    try {
      return String(this.options.credentials.get(WECHAT_CREDENTIAL_REF) || '').trim();
    } catch {
      return '';
    }
  }

  snapshot(): WechatIlinkStatusSnapshot {
    return {
      accountId: WECHAT_ILINK_ACCOUNT_ID,
      status: this.state.status,
      connected: this.state.connected,
      ilinkBotId: this.state.ilinkBotId,
      ilinkUserId: this.state.ilinkUserId,
      ...(this.qrCodeDataUrl ? {qrCodeDataUrl: this.qrCodeDataUrl} : {}),
      ...(this.qrCodeUrl ? {qrCodeUrl: this.qrCodeUrl} : {}),
      ...(this.qrStatusMessage ? {qrStatusMessage: this.qrStatusMessage} : {}),
      lastEventAt: this.state.lastEventAt,
      lastInboundAt: this.state.lastInboundAt,
      ingestedCount: this.state.ingestedCount,
      error: this.state.error || this.state.pending.find(turn => turn.error)?.error || this.state.failed.at(-1)?.error || '',
    };
  }

  async startLogin(): Promise<WechatIlinkStatusSnapshot> {
    this.stopped = false;
    this.qrPollController?.abort();
    this.qrPollController = new AbortController();

    const qr = await this.client.getBotQrCode(
      ILINK_DEFAULT_BOT_TYPE,
      ILINK_DEFAULT_BASE_URL,
    );
    const content = String(qr.qrcode_img_content || '').trim();
    if (!qr.qrcode || !content) {
      throw new Error(
        qr.errmsg || 'WeChat iLink did not return a QR code payload.',
      );
    }
    this.qrCodeUrl = content;
    this.qrCodeDataUrl = content.startsWith('data:image/')
      ? content
      : renderQrSvgDataUrl(content);
    this.qrStatusMessage = '请使用个人微信扫码连接';
    this.state.status = 'qr_ready';
    this.state.error = '';
    this.saveState();

    void this.pollQrLoginLoop(qr.qrcode, this.qrPollController.signal);
    return this.snapshot();
  }

  private async pollQrLoginLoop(
    initialQrcode: string,
    signal: AbortSignal,
  ): Promise<void> {
    let qrcode = initialQrcode;
    let pollBaseUrl = ILINK_DEFAULT_BASE_URL;
    let refreshCount = 0;
    const deadline = Date.now() + 5 * 60_000;
    const pollDelay = this.options.qrPollIntervalMs ?? 800;

    while (!signal.aborted && !this.stopped && Date.now() < deadline) {
      try {
        const res = await this.client.getQrCodeStatus(qrcode, {
          baseUrl: pollBaseUrl,
          signal,
        });
        if (signal.aborted || this.stopped) {
          return;
        }
        if (res.status === 'wait') {
          await sleepAbortable(pollDelay, signal);
          continue;
        }
        if (res.status === 'scaned') {
          this.state.status = 'scaned';
          this.qrStatusMessage = '已扫码，请在手机微信上点击确认';
          this.saveState();
          await sleepAbortable(pollDelay, signal);
          continue;
        }
        if (res.status === 'scaned_but_redirect') {
          if (res.redirect_host) {
            pollBaseUrl = `https://${res.redirect_host}`;
          }
          this.state.status = 'scaned';
          this.qrStatusMessage = '已扫码，正在确认接入节点…';
          this.saveState();
          await sleepAbortable(pollDelay, signal);
          continue;
        }
        if (res.status === 'expired') {
          refreshCount += 1;
          if (refreshCount > MAX_QR_REFRESH) {
            this.state.status = this.state.connected ? 'connected' : 'disconnected';
            this.state.error = '二维码已过期，请点击重新生成。';
            this.qrCodeDataUrl = '';
            this.qrCodeUrl = '';
            this.qrStatusMessage = '';
            this.saveState();
            return;
          }
          const nextQr = await this.client.getBotQrCode(
            ILINK_DEFAULT_BOT_TYPE,
            ILINK_DEFAULT_BASE_URL,
          );
          qrcode = nextQr.qrcode;
          pollBaseUrl = ILINK_DEFAULT_BASE_URL;
          this.qrCodeUrl = nextQr.qrcode_img_content;
          this.qrCodeDataUrl = nextQr.qrcode_img_content.startsWith('data:image/')
            ? nextQr.qrcode_img_content
            : renderQrSvgDataUrl(nextQr.qrcode_img_content);
          this.state.status = 'qr_ready';
          this.qrStatusMessage = '二维码已刷新，请重新扫码';
          this.saveState();
          await sleepAbortable(pollDelay, signal);
          continue;
        }
        if (res.status === 'binded_redirect') {
          if (this.readToken()) {
            this.state.connected = true;
            this.state.status = 'connected';
            this.state.error = '';
            this.qrCodeDataUrl = '';
            this.qrCodeUrl = '';
            this.qrStatusMessage = '';
            this.saveState();
            this.startMonitor();
            return;
          }
          this.state.status = 'error';
          this.state.error = '该机器人已绑定其他终端且本机未保存凭证，请刷新二维码重试。';
          this.saveState();
          return;
        }
        if (res.status === 'need_verifycode' || res.status === 'verify_code_blocked') {
          this.state.status = 'error';
          this.state.error = '微信需要额外配对校验，请稍后重新生成二维码。';
          this.saveState();
          return;
        }
        if (res.status === 'confirmed') {
          const token = String(res.bot_token || '').trim();
          const botId = String(res.ilink_bot_id || '').trim();
          if (!token || !botId) {
            throw new Error('WeChat confirmed login without bot_token or ilink_bot_id.');
          }
          this.monitorController?.abort();
          await this.monitorPromise;
          if (signal.aborted || this.stopped) {
            return;
          }
          if (this.state.ilinkBotId !== botId || this.state.ilinkUserId !== res.ilink_user_id) {
            this.state = defaultPersistedState();
          }
          this.options.credentials.set(WECHAT_CREDENTIAL_REF, token);
          this.state.connected = true;
          this.state.status = 'connected';
          this.state.ilinkBotId = botId;
          this.state.ilinkUserId = String(res.ilink_user_id || '').trim();
          this.state.baseUrl = String(res.baseurl || ILINK_DEFAULT_BASE_URL).trim();
          this.state.error = '';
          this.state.lastEventAt = Date.now();
          this.qrCodeDataUrl = '';
          this.qrCodeUrl = '';
          this.qrStatusMessage = '';
          this.saveState();
          this.log(`wechat ilink connected bot=${botId}`);
          this.startMonitor();
          return;
        }
      } catch (error) {
        if (signal.aborted || this.stopped) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        this.log(`wechat ilink qr poll warning: ${message}`);
        this.state.status = 'error';
        this.state.error = message;
        this.saveState();
        return;
      }
    }
  }

  startIfConnected(): void {
    this.stopped = false;
    if (!this.state.connected) {
      return;
    }
    if (!this.readToken()) {
      this.state.status = 'auth_required';
      this.state.error = '微信连接凭证缺失，请重新扫码连接。';
      this.saveState();
      return;
    }
    this.startMonitor();
  }

  startMonitor(): void {
    if (this.monitorPromise || this.stopped) {
      return;
    }
    const token = this.readToken();
    if (!token) {
      return;
    }
    this.monitorController = new AbortController();
    const controller = this.monitorController;
    const signal = controller.signal;
    this.monitorPromise = Promise.all([
      this.runMonitorLoop(signal).finally(() => controller.abort()),
      this.runQueueWorker('collect', signal),
      this.runQueueWorker('reply', signal),
    ]).then(() => {}).finally(() => {
      this.monitorPromise = null;
      this.monitorController = null;
    });
  }

  private async runQueueWorker(stage: 'collect' | 'reply', signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const turn = stage === 'collect'
        ? this.state.pending.find(candidate => !candidate.collected)
        : this.state.pending[0];
      if (!turn || (stage === 'reply' && !turn.collected)) {
        try {
          await once(this.queueEvents, 'change', {signal});
        } catch (error) {
          if (!signal.aborted) {
            throw error;
          }
        }
        continue;
      }
      await this.processPending(turn, stage, signal);
      this.queueEvents.emit('change');
    }
  }

  private async runMonitorLoop(signal: AbortSignal): Promise<void> {
    const token = this.readToken();
    if (!token) {
      return;
    }
    const baseUrl = this.state.baseUrl || ILINK_DEFAULT_BASE_URL;
    let timeoutMs = this.options.longPollTimeoutMs ?? 35_000;
    let failures = 0;

    void this.client.notifyStart(baseUrl, token).catch(() => {});

    while (!signal.aborted && !this.stopped && this.state.connected) {
      const liveToken = this.readToken();
      if (!liveToken) {
        this.state.status = 'auth_required';
        this.saveState();
        return;
      }
      try {
        const resp = await this.client.getUpdates({
          baseUrl,
          token: liveToken,
          getUpdatesBuf: this.state.getUpdatesBuf,
          timeoutMs,
          signal,
        });
        if (signal.aborted || this.stopped) {
          return;
        }
        if (
          resp.longpolling_timeout_ms != null &&
          resp.longpolling_timeout_ms > 0
        ) {
          timeoutMs = resp.longpolling_timeout_ms;
        }
        const isError =
          (resp.ret !== undefined && resp.ret !== 0) ||
          (resp.errcode !== undefined && resp.errcode !== 0);
        if (isError) {
          if (
            resp.errcode === ILINK_STALE_TOKEN_ERRCODE ||
            resp.ret === ILINK_STALE_TOKEN_ERRCODE
          ) {
            this.state.status = 'auth_required';
            this.state.error = '微信登录态已过期，请重新扫码连接。';
            this.saveState();
            return;
          }
          failures += 1;
          const baseDelay = this.options.monitorRetryDelayMs ?? 2_000;
          const backoff = Math.min(30_000, baseDelay * Math.pow(2, Math.min(failures - 1, 4)));
          this.log(
            `wechat ilink getupdates api error ret=${resp.ret} errcode=${resp.errcode} retryIn=${backoff}ms`,
          );
          await sleepAbortable(backoff, signal);
          continue;
        }

        failures = 0;
        this.state.status = 'connected';
        this.state.error = '';
        this.state.lastEventAt = Date.now();
        for (const msg of resp.msgs || []) {
          const id = messageIdOf(msg);
          if (msg.message_type !== MessageType.USER || msg.group_id ||
              !msg.from_user_id || msg.from_user_id !== this.state.ilinkUserId ||
              (msg.to_user_id && msg.to_user_id !== this.state.ilinkBotId) ||
              this.isDuplicate(id) || this.state.pending.some(turn => messageIdOf(turn.msg) === id) ||
              this.state.failed.some(turn => messageIdOf(turn.msg) === id)) {
            continue;
          }
          this.state.lastInboundAt = Date.now();
          if (msg.context_token) {
            this.state.contextTokens[msg.from_user_id] = msg.context_token;
          }
          this.state.pending.push({msg, resourceIds: [], nextItem: 0, receipts: [], attempts: 0});
        }
        this.state.getUpdatesBuf = resp.get_updates_buf || this.state.getUpdatesBuf;
        this.saveState();
        this.queueEvents.emit('change');
      } catch (error) {
        if (signal.aborted || this.stopped) {
          return;
        }
        failures += 1;
        const baseDelay = this.options.monitorRetryDelayMs ?? 2_000;
        const backoff = Math.min(30_000, baseDelay * Math.pow(2, Math.min(failures - 1, 4)));
        const message = error instanceof Error ? error.message : String(error);
        this.log(`wechat ilink poll error (${failures}): ${message}`);
        await sleepAbortable(backoff, signal);
      }
    }
  }

  private isDuplicate(msgId: string): boolean {
    return this.state.recentMsgIds.includes(msgId);
  }

  private markSeen(msgId: string): void {
    this.state.recentMsgIds.push(msgId);
    if (this.state.recentMsgIds.length > MAX_RECENT_MSG_IDS) {
      this.state.recentMsgIds = this.state.recentMsgIds.slice(-MAX_RECENT_MSG_IDS);
    }
    this.saveState();
  }

  private async processPending(turn: PendingTurn, stage: 'collect' | 'reply', signal: AbortSignal): Promise<void> {
    const msg = turn.msg;
    const userId = this.state.ilinkUserId;
    const messageId = messageIdOf(msg);
    const items = msg.item_list || [];
    const {text, quoteText} = extractTextAndQuote(items);
    const transcript = items.map(item => item.voice_item?.text).filter(Boolean).join('\n');
    const instruction = [text, transcript].filter(Boolean).join('\n\n');
    const prompt = [instruction, quoteText && '引用：' + quoteText].filter(Boolean).join('\n\n');
    const media = items.filter(item => item.image_item || item.file_item || item.video_item || item.voice_item);
    const textItems = items.filter(item => item.type === MessageItemType.TEXT);
    const archiveVoice = requestsVoiceNote(instruction);
    const work: MessageItem[][] = media
      .filter(item => !item.voice_item || archiveVoice)
      .map(item => [...textItems, item]);
    const links = parseSharedLinks(unquotedText(text));
    for (const url of links) {
      work.push([{type: MessageItemType.TEXT, text_item: {text: url}}]);
    }
    if (!media.length && !links.length && text) {
      work.push(items);
    }

    try {
      if (msg.from_user_id !== userId || (msg.to_user_id && msg.to_user_id !== this.state.ilinkBotId)) {
        throw new UndeliverableTurn('排队的消息属于其他微信连接。');
      }
      while (stage === 'collect' && !requestsChatOnly(instruction) && turn.nextItem < work.length) {
        signal.throwIfAborted();
        const receipt = await this.ingestMessage({...msg, item_list: work[turn.nextItem]}, userId, turn, prompt);
        turn.receipts.push(receipt);
        turn.nextItem++;
        turn.attempts = 0;
        this.saveState();
        signal.throwIfAborted();
      }
      if (stage === 'collect') {
        turn.collected = true;
        delete turn.error;
        this.saveState();
        return;
      }
      if (turn.reply === undefined) {
        turn.reply = this.options.replyToTurn && (prompt || turn.resourceIds.length)
          ? await this.options.replyToTurn({
              botId: this.state.ilinkBotId, userId, messageId, text: instruction,
              ...(quoteText ? {quotedText: quoteText} : {}),
              archived: turn.resourceIds.length > 0,
              resourceIds: media.length || links.length ? [...turn.resourceIds] : [],
              signal,
            })
          : turn.receipts.filter(Boolean).join('\n');
        signal.throwIfAborted();
        turn.attempts = 0;
        this.saveState();
      }
      if (turn.reply) {
        if (turn.sending) {
          throw new Error('上一条微信回复的送达状态未知，请在微信中查看。');
        }
        const contextToken = msg.context_token || this.state.contextTokens[userId];
        if (!contextToken) {
          throw new UndeliverableTurn('微信没有提供当前会话的回复凭证。');
        }
        turn.sending = true;
        this.saveState();
        await this.client.sendTextMessage({
          baseUrl: this.state.baseUrl, token: this.readToken(), toUserId: userId,
          text: turn.reply, contextToken, clientId: 'mp-weixin-' + messageId,
        });
        signal.throwIfAborted();
      }
      this.state.pending.shift();
      this.markSeen(messageId);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      turn.attempts++;
      turn.error = error instanceof Error ? error.message : String(error);
      this.state.error = turn.error;
      if (turn.sending || error instanceof IlinkSendRejected || error instanceof UndeliverableTurn) {
        if (turn.sending && !(error instanceof IlinkSendRejected)) {
          turn.error = '微信回复的送达状态未知，请在微信中查看。';
          this.state.error = turn.error;
        }
        this.state.pending.splice(this.state.pending.indexOf(turn), 1);
        this.state.failed.push(turn);
        this.log('WeChat queued message failed ' + messageId + ': ' + turn.error);
        this.saveState();
        return;
      }
      this.saveState();
      if (turn.attempts >= 3) {
        await sleepAbortable(60_000, signal);
      } else {
        await sleepAbortable((this.options.monitorRetryDelayMs ?? 2000) * turn.attempts, signal);
      }
    }
  }

  private async ingestMessage(
    msg: WeixinMessage,
    fromUserId: string,
    turn: PendingTurn,
    originalText: string,
  ): Promise<string> {
    const items = msg.item_list || [];
    const {text, quoteText} = extractTextAndQuote(items);
    const voiceItem = items.find(i => i.type === MessageItemType.VOICE)?.voice_item;
    const voiceTranscript = String(voiceItem?.text || '').trim();
    const combinedText = [text, voiceTranscript, quoteText ? `引用：${quoteText}` : '']
      .filter(Boolean)
      .join('\n\n')
      .trim();

    const imageItem = items.find(i => i.type === MessageItemType.IMAGE)?.image_item;
    const fileItem = items.find(i => i.type === MessageItemType.FILE)?.file_item;
    const videoItem = items.find(i => i.type === MessageItemType.VIDEO)?.video_item;
    const publishedAt = Number(msg.create_time_ms) || Date.now();
    const svc = this.options.resources();
    const authorLabel = fromUserId ? '微信本人' : '微信';

    // 1. Image attachment
    if (
      imageItem &&
      (imageItem.media?.encrypt_query_param || imageItem.media?.full_url)
    ) {
      const buf = await this.client.downloadMedia({
        cdnBaseUrl: this.state.cdnBaseUrl || ILINK_CDN_BASE_URL,
        encryptQueryParam: imageItem.media?.encrypt_query_param,
        fullUrl: imageItem.media?.full_url,
        aesKeyBase64: imageItem.media?.aes_key,
        hexAesKey: imageItem.aeskey,
      });
      const ext = detectMediaExtension(buf, '.jpg');
      const tempDir = mkdtempSync(join(tmpdir(), 'mp-wechat-img-'));
      try {
        const tempFile = join(tempDir, `image${ext}`);
        writeFileSync(tempFile, buf);
        const caption = combinedText || '微信图片收藏';
        const entry = await svc.saveDirectPost({
          text: combinedText || '[微信图片]',
          title: caption.slice(0, 60),
          sourceAccount: WECHAT_ILINK_ACCOUNT_ID,
          platform: 'wechat',
          authorName: authorLabel,
          authorHandle: fromUserId,
          publishedAt,
          localFilePath: tempFile,
          mediaFiles: [
            {
              kind: 'image',
              sourcePath: tempFile,
              filename: `1${ext}`,
              bytes: buf.length,
            },
          ],
          coverage: 'Image received via WeChat iLink, decrypted and saved locally.',
        });
        this.recordIngested(entry, turn);
        return `已收入 MP 图片${combinedText ? `：${combinedText.slice(0, 24)}` : ''}`;
      } finally {
        rmSync(tempDir, {recursive: true, force: true});
      }
    }

    // 2. File attachment
    if (
      fileItem &&
      (fileItem.media?.encrypt_query_param || fileItem.media?.full_url)
    ) {
      const buf = await this.client.downloadMedia({
        cdnBaseUrl: this.state.cdnBaseUrl || ILINK_CDN_BASE_URL,
        encryptQueryParam: fileItem.media?.encrypt_query_param,
        fullUrl: fileItem.media?.full_url,
        aesKeyBase64: fileItem.media?.aes_key,
      });
      const safeName = sanitizeFilename(fileItem.file_name, `wechat-file${detectMediaExtension(buf, '.bin')}`);
      const tempDir = mkdtempSync(join(tmpdir(), 'mp-wechat-file-'));
      try {
        const tempFile = join(tempDir, safeName);
        writeFileSync(tempFile, buf);
        const entry = await svc.saveDirectPost({
          text: combinedText || `文件：${safeName} (${buf.length} bytes)`,
          title: safeName,
          sourceAccount: WECHAT_ILINK_ACCOUNT_ID,
          platform: 'wechat',
          authorName: authorLabel,
          authorHandle: fromUserId,
          publishedAt,
          localFilePath: tempFile,
          coverage: `File "${safeName}" received via WeChat iLink, decrypted and saved locally.`,
        });
        this.recordIngested(entry, turn);
        return `已收入 MP 文件：${safeName}`;
      } finally {
        rmSync(tempDir, {recursive: true, force: true});
      }
    }

    // 3. Video attachment
    if (
      videoItem &&
      (videoItem.media?.encrypt_query_param || videoItem.media?.full_url)
    ) {
      const buf = await this.client.downloadMedia({
        cdnBaseUrl: this.state.cdnBaseUrl || ILINK_CDN_BASE_URL,
        encryptQueryParam: videoItem.media?.encrypt_query_param,
        fullUrl: videoItem.media?.full_url,
        aesKeyBase64: videoItem.media?.aes_key,
      });
      const ext = detectMediaExtension(buf, '.mp4');
      const tempDir = mkdtempSync(join(tmpdir(), 'mp-wechat-video-'));
      try {
        const videoFile = join(tempDir, `1${ext}`);
        writeFileSync(videoFile, buf);
        const mediaFiles: Array<{
          kind: 'image' | 'video' | 'audio';
          sourcePath: string;
          filename?: string;
          bytes?: number;
        }> = [];
        if (
          videoItem.thumb_media?.aes_key &&
          (videoItem.thumb_media.encrypt_query_param || videoItem.thumb_media.full_url)
        ) {
          try {
            const thumbBuf = await this.client.downloadMedia({
              cdnBaseUrl: this.state.cdnBaseUrl || ILINK_CDN_BASE_URL,
              encryptQueryParam: videoItem.thumb_media.encrypt_query_param,
              fullUrl: videoItem.thumb_media.full_url,
              aesKeyBase64: videoItem.thumb_media.aes_key,
            });
            const thumbExt = detectMediaExtension(thumbBuf, '.jpg');
            const thumbFile = join(tempDir, `thumb${thumbExt}`);
            writeFileSync(thumbFile, thumbBuf);
            mediaFiles.push({
              kind: 'image',
              sourcePath: thumbFile,
              filename: `thumb${thumbExt}`,
              bytes: thumbBuf.length,
            });
          } catch {
            // Optional video thumbnail failure does not block saving the video.
          }
        }
        mediaFiles.push({
          kind: 'video',
          sourcePath: videoFile,
          filename: `1${ext}`,
          bytes: buf.length,
        });
        const entry = await svc.saveDirectPost({
          text: combinedText || '[微信视频]',
          title: combinedText ? combinedText.slice(0, 60) : '微信视频收藏',
          sourceAccount: WECHAT_ILINK_ACCOUNT_ID,
          platform: 'wechat',
          authorName: authorLabel,
          authorHandle: fromUserId,
          publishedAt,
          localFilePath: videoFile,
          mediaFiles,
          coverage: 'Video received via WeChat iLink, decrypted and saved locally.',
        });
        this.recordIngested(entry, turn);
        return `已收入 MP 视频${combinedText ? `：${combinedText.slice(0, 24)}` : ''}`;
      } finally {
        rmSync(tempDir, {recursive: true, force: true});
      }
    }

    // 4. Voice message (with optional server transcription + encrypted audio)
    if (voiceItem) {
      const tempDir = mkdtempSync(join(tmpdir(), 'mp-wechat-voice-'));
      try {
        let localVoicePath: string | undefined;
        let voiceExt = '.silk';
        let voiceBytes = 0;
        if (
          voiceItem.media?.aes_key &&
          (voiceItem.media.encrypt_query_param || voiceItem.media.full_url)
        ) {
          try {
            const buf = await this.client.downloadMedia({
              cdnBaseUrl: this.state.cdnBaseUrl || ILINK_CDN_BASE_URL,
              encryptQueryParam: voiceItem.media.encrypt_query_param,
              fullUrl: voiceItem.media.full_url,
              aesKeyBase64: voiceItem.media.aes_key,
            });
            voiceExt = detectMediaExtension(buf, '.silk');
            voiceBytes = buf.length;
            localVoicePath = join(tempDir, `1${voiceExt}`);
            writeFileSync(localVoicePath, buf);
          } catch (error) {
            this.log(
              `wechat ilink voice media download warning: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        const playableAudio = ['.wav', '.mp3', '.m4a', '.ogg'].includes(
          extname(localVoicePath || '').toLowerCase(),
        );
        const body = combinedText || '[微信语音消息]';
        const entry = await svc.saveDirectPost({
          text: body,
          title: voiceTranscript
            ? voiceTranscript.slice(0, 60)
            : '微信语音笔记',
          sourceAccount: WECHAT_ILINK_ACCOUNT_ID,
          platform: 'wechat',
          authorName: authorLabel,
          authorHandle: fromUserId,
          publishedAt,
          localFilePath: localVoicePath,
          ...(localVoicePath && playableAudio
            ? {
                mediaFiles: [
                  {
                    kind: 'audio' as const,
                    sourcePath: localVoicePath,
                    filename: `1${voiceExt}`,
                    bytes: voiceBytes,
                  },
                ],
              }
            : {}),
          coverage: voiceTranscript
            ? 'Voice transcription and audio received via WeChat iLink.'
            : 'Voice message received via WeChat iLink.',
        });
        this.recordIngested(entry, turn);
        return `已收入 MP 语音${voiceTranscript ? `：${voiceTranscript.slice(0, 28)}` : ''}`;
      } finally {
        rmSync(tempDir, {recursive: true, force: true});
      }
    }

    // 5. Links inside text message (mp.weixin.qq.com / X / Xiaohongshu / Douyin / any web URL)
    const links = parseSharedLinks(unquotedText(text));
    if (links.length > 0) {
      const titles: string[] = [];
      let needsVerify = false;
      for (const url of links) {
        const entry = await svc.add({
          url,
          text: originalText,
          note: originalText !== url ? originalText : '',
          sourceAccount: WECHAT_ILINK_ACCOUNT_ID,
          capture: true,
        });
        this.recordIngested(entry, turn);
        const title = entry.collection?.title || url;
        titles.push(title);
        if (/verification_required/i.test(entry.collection?.captureError || '')) {
          needsVerify = true;
        }
      }
      const label = titles[0] || links[0];
      return needsVerify
        ? `已记录链接到 MP（需在内置浏览器完成安全验证）：${label.slice(0, 36)}`
        : `已收入 MP：${label.slice(0, 36)}${titles.length > 1 ? ` 等 ${titles.length} 篇` : ''}`;
    }

    // 6. Plain text / flash thought
    if (combinedText) {
      const firstLine = combinedText.split(/\r?\n/)[0] || combinedText;
      const entry = await svc.saveDirectPost({
        text: combinedText,
        title: firstLine.slice(0, 80),
        sourceAccount: WECHAT_ILINK_ACCOUNT_ID,
        platform: 'wechat',
        authorName: '微信闪念',
        authorHandle: fromUserId,
        publishedAt,
        coverage: 'WeChat flash note received via iLink and stored locally.',
      });
      this.recordIngested(entry, turn);
      return `已收入 MP 闪念：${firstLine.slice(0, 28)}`;
    }

    return '';
  }

  private recordIngested(entry: CollectedResource, turn: PendingTurn): void {
    turn.resourceIds.push(entry.id);
    this.state.ingestedCount += 1;
    this.state.lastEventAt = Date.now();
    this.options.onIngested?.(entry);
  }

  async disconnect(): Promise<WechatIlinkStatusSnapshot> {
    const token = this.readToken();
    const baseUrl = this.state.baseUrl || ILINK_DEFAULT_BASE_URL;
    this.stop();
    await this.monitorPromise;
    if (token) {
      await this.client.notifyStop(baseUrl, token).catch(() => {});
    }
    try {
      this.options.credentials.delete(WECHAT_CREDENTIAL_REF);
    } catch {
      // Missing credential entry is safe to ignore.
    }
    this.qrCodeDataUrl = '';
    this.qrCodeUrl = '';
    this.qrStatusMessage = '';
    this.state = defaultPersistedState();
    this.saveState();
    return this.snapshot();
  }

  stop(): void {
    this.stopped = true;
    this.qrPollController?.abort();
    this.qrPollController = null;
    this.monitorController?.abort();
    this.monitorController = null;
  }
}
