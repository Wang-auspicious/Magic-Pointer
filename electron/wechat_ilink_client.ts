import {createDecipheriv, randomBytes, randomUUID} from 'node:crypto';

export const ILINK_DEFAULT_BASE_URL = 'https://ilinkai.weixin.qq.com';
export const ILINK_CDN_BASE_URL = 'https://novac2c.cdn.weixin.qq.com/c2c';
export const ILINK_DEFAULT_BOT_TYPE = '3';
export const ILINK_APP_ID = 'bot';
export const ILINK_CHANNEL_VERSION = '2.4.10';
// Encoded as 0x00MMNNPP for 2.4.10 -> (2 << 16) | (4 << 8) | 10 = 132106.
export const ILINK_APP_CLIENT_VERSION = '132106';
export const ILINK_STALE_TOKEN_ERRCODE = -14;

export const MessageType = {
  NONE: 0,
  USER: 1,
  BOT: 2,
} as const;

export const MessageItemType = {
  NONE: 0,
  TEXT: 1,
  IMAGE: 2,
  VOICE: 3,
  FILE: 4,
  VIDEO: 5,
  TOOL_CALL_START: 11,
  TOOL_CALL_RESULT: 12,
} as const;

export const MessageState = {
  NEW: 0,
  GENERATING: 1,
  FINISH: 2,
} as const;

export const TypingStatus = {
  TYPING: 1,
  CANCEL: 2,
} as const;

export interface BaseInfo {
  channel_version?: string;
  bot_agent?: string;
}

export interface TextItem {
  text?: string;
}

export interface CDNMedia {
  encrypt_query_param?: string;
  aes_key?: string;
  encrypt_type?: number;
  full_url?: string;
}

export interface ImageItem {
  media?: CDNMedia;
  thumb_media?: CDNMedia;
  aeskey?: string;
  url?: string;
  mid_size?: number;
  thumb_size?: number;
  thumb_height?: number;
  thumb_width?: number;
  hd_size?: number;
}

export interface VoiceItem {
  media?: CDNMedia;
  encode_type?: number;
  bits_per_sample?: number;
  sample_rate?: number;
  playtime?: number;
  text?: string;
}

export interface FileItem {
  media?: CDNMedia;
  file_name?: string;
  md5?: string;
  len?: string;
}

export interface VideoItem {
  media?: CDNMedia;
  video_size?: number;
  play_length?: number;
  video_md5?: string;
  thumb_media?: CDNMedia;
  thumb_size?: number;
  thumb_height?: number;
  thumb_width?: number;
}

export interface RefMessage {
  message_item?: MessageItem;
  title?: string;
  svr_id?: string;
}

export interface MessageItem {
  type?: number;
  create_time_ms?: number;
  update_time_ms?: number;
  is_completed?: boolean;
  msg_id?: string;
  ref_msg?: RefMessage;
  text_item?: TextItem;
  image_item?: ImageItem;
  voice_item?: VoiceItem;
  file_item?: FileItem;
  video_item?: VideoItem;
}

export interface WeixinMessage {
  seq?: number;
  message_id?: string;
  from_user_id?: string;
  to_user_id?: string;
  client_id?: string;
  create_time_ms?: number;
  update_time_ms?: number;
  delete_time_ms?: number;
  session_id?: string;
  group_id?: string;
  message_type?: number;
  message_state?: number;
  item_list?: MessageItem[];
  context_token?: string;
  run_id?: string;
}

export interface QRCodeResponse {
  qrcode: string;
  qrcode_img_content: string;
  ret?: number;
  errmsg?: string;
}

export type QRLoginStatus =
  | 'wait'
  | 'scaned'
  | 'confirmed'
  | 'expired'
  | 'scaned_but_redirect'
  | 'need_verifycode'
  | 'verify_code_blocked'
  | 'binded_redirect';

export interface QRStatusResponse {
  status: QRLoginStatus;
  bot_token?: string;
  ilink_bot_id?: string;
  baseurl?: string;
  ilink_user_id?: string;
  redirect_host?: string;
}

export interface GetUpdatesResp {
  ret?: number;
  errcode?: number;
  errmsg?: string;
  msgs?: WeixinMessage[];
  sync_buf?: string;
  get_updates_buf?: string;
  longpolling_timeout_ms?: number;
}

export interface SendMessageReq {
  msg?: WeixinMessage;
}

export interface SendMessageResp {
  message_id?: string;
  ret?: number;
  errcode?: number;
  errmsg?: string;
}

export class IlinkSendRejected extends Error {
  constructor(readonly code: number) {
    super(`WeChat refused the reply (code ${code}).`);
    this.name = 'IlinkSendRejected';
  }
}

export interface GetConfigResp {
  ret?: number;
  errmsg?: string;
  typing_ticket?: string;
}

const LOSSLESS_ID_FIELDS = new Set(['message_id', 'msg_id', 'svr_id']);

/**
 * Quote uint64 identifiers before JSON.parse so precision is never lost.
 */
export function parseIlinkJson<T>(rawText: string): T {
  let output = '';
  let index = 0;
  while (index < rawText.length) {
    if (rawText[index] !== '"') {
      output += rawText[index++];
      continue;
    }

    const stringStart = index;
    index++;
    let escaped = false;
    while (index < rawText.length) {
      const char = rawText[index++];
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        break;
      }
    }
    const stringToken = rawText.slice(stringStart, index);
    output += stringToken;

    let cursor = index;
    while (/\s/.test(rawText[cursor] ?? '')) {
      cursor++;
    }
    if (rawText[cursor] !== ':') {
      continue;
    }

    let key: unknown;
    try {
      key = JSON.parse(stringToken);
    } catch {
      continue;
    }
    if (typeof key !== 'string' || !LOSSLESS_ID_FIELDS.has(key)) {
      continue;
    }

    output += rawText.slice(index, cursor + 1);
    cursor++;
    while (/\s/.test(rawText[cursor] ?? '')) {
      output += rawText[cursor++];
    }
    const numberStart = cursor;
    if (rawText[cursor] === '-') {
      cursor++;
    }
    while (/\d/.test(rawText[cursor] ?? '')) {
      cursor++;
    }
    if (
      cursor > numberStart &&
      !(cursor === numberStart + 1 && rawText[numberStart] === '-')
    ) {
      output += `"${rawText.slice(numberStart, cursor)}"`;
      index = cursor;
    } else {
      index = numberStart;
    }
  }
  return JSON.parse(output) as T;
}

export function parseIlinkAesKey(
  aesKeyBase64: string,
  hexAesKey?: string,
): Buffer {
  if (hexAesKey && /^[0-9a-fA-F]{32}$/.test(hexAesKey.trim())) {
    return Buffer.from(hexAesKey.trim(), 'hex');
  }
  const clean = aesKeyBase64.trim();
  if (!clean) {
    throw new Error('Missing AES key for iLink media decryption.');
  }
  const decoded = Buffer.from(clean, 'base64');
  if (decoded.length === 16) {
    return decoded;
  }
  if (decoded.length === 32) {
    const ascii = decoded.toString('ascii');
    if (/^[0-9a-fA-F]{32}$/.test(ascii)) {
      return Buffer.from(ascii, 'hex');
    }
  }
  throw new Error(
    `Invalid iLink AES key length: expected 16 bytes or 32-char hex, got ${decoded.length}.`,
  );
}

export function decryptIlinkAesEcb(ciphertext: Buffer, key: Buffer): Buffer {
  const decipher = createDecipheriv('aes-128-ecb', key, null);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function detectMediaExtension(buf: Buffer, fallbackExt: string): string {
  if (buf.length >= 4) {
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return '.png';
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return '.jpg';
    }
    if (buf.subarray(0, 4).toString('ascii') === 'GIF8') {
      return '.gif';
    }
    if (buf[0] === 0x42 && buf[1] === 0x4d) {
      return '.bmp';
    }
    if (buf.subarray(0, 4).toString('ascii') === '%PDF') {
      return '.pdf';
    }
  }
  if (buf.length >= 12) {
    const riff = buf.subarray(0, 4).toString('ascii');
    const fourcc = buf.subarray(8, 12).toString('ascii');
    if (riff === 'RIFF' && fourcc === 'WEBP') {
      return '.webp';
    }
    if (riff === 'RIFF' && fourcc === 'WAVE') {
      return '.wav';
    }
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      return '.mp4';
    }
  }
  if (buf.length >= 9 && buf.subarray(0, 9).toString('ascii') === '#!SILK_V3') {
    return '.silk';
  }
  if (
    buf.length >= 10 &&
    buf.subarray(0, 10).toString('ascii') === '\x02#!SILK_V3'
  ) {
    return '.silk';
  }
  if (
    buf.length >= 3 &&
    (buf.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))
  ) {
    return '.mp3';
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return '.ogg';
  }
  return fallbackExt;
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

function randomWechatUin(): string {
  const uint32 = randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(uint32), 'utf-8').toString('base64');
}

function combineSignals(
  timeoutMs: number | undefined,
  external?: AbortSignal,
): {signal?: AbortSignal; cleanup: () => void} {
  const internal =
    timeoutMs !== undefined && timeoutMs > 0 ? new AbortController() : undefined;
  const timer =
    internal && timeoutMs !== undefined
      ? setTimeout(() => internal.abort(), timeoutMs)
      : undefined;

  if (!external) {
    return {
      signal: internal?.signal,
      cleanup: () => {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      },
    };
  }
  if (!internal) {
    return {
      signal: external,
      cleanup: () => {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      },
    };
  }
  if (external.aborted) {
    internal.abort();
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    return {signal: internal.signal, cleanup: () => {}};
  }
  const onAbort = () => internal.abort();
  external.addEventListener('abort', onAbort, {once: true});
  return {
    signal: internal.signal,
    cleanup: () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      external.removeEventListener('abort', onAbort);
    },
  };
}

export interface WeixinIlinkClientOptions {
  fetchImpl?: typeof fetch;
  botAgent?: string;
}

export class WeixinIlinkClient {
  private readonly fetchImpl: typeof fetch;
  private readonly botAgent: string;

  constructor(options: WeixinIlinkClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.botAgent = options.botAgent || 'LearningHarness/1.0.71';
  }

  private buildBaseInfo(): BaseInfo {
    return {
      channel_version: ILINK_CHANNEL_VERSION,
      bot_agent: this.botAgent,
    };
  }

  private commonHeaders(): Record<string, string> {
    return {
      'iLink-App-Id': ILINK_APP_ID,
      'iLink-App-ClientVersion': ILINK_APP_CLIENT_VERSION,
    };
  }

  private postHeaders(token?: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      AuthorizationType: 'ilink_bot_token',
      'X-WECHAT-UIN': randomWechatUin(),
      ...this.commonHeaders(),
    };
    if (token && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
    return headers;
  }

  private async getJson<T>(
    baseUrl: string,
    endpoint: string,
    timeoutMs?: number,
    externalSignal?: AbortSignal,
  ): Promise<T> {
    const url = new URL(endpoint, ensureTrailingSlash(baseUrl));
    const {signal, cleanup} = combineSignals(timeoutMs, externalSignal);
    try {
      const res = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: this.commonHeaders(),
        ...(signal ? {signal} : {}),
      });
      const rawText = await res.text();
      if (!res.ok) {
        throw new Error(`iLink GET ${endpoint} HTTP ${res.status}: ${rawText}`);
      }
      return parseIlinkJson<T>(rawText);
    } finally {
      cleanup();
    }
  }

  private async postJson<T>(
    baseUrl: string,
    endpoint: string,
    body: Record<string, unknown>,
    options: {
      token?: string;
      timeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const url = new URL(endpoint, ensureTrailingSlash(baseUrl));
    const {signal, cleanup} = combineSignals(options.timeoutMs, options.signal);
    try {
      const res = await this.fetchImpl(url.toString(), {
        method: 'POST',
        headers: this.postHeaders(options.token),
        body: JSON.stringify({
          ...body,
          base_info: this.buildBaseInfo(),
        }),
        ...(signal ? {signal} : {}),
      });
      const rawText = await res.text();
      if (!res.ok) {
        throw new Error(`iLink POST ${endpoint} HTTP ${res.status}: ${rawText}`);
      }
      return parseIlinkJson<T>(rawText);
    } finally {
      cleanup();
    }
  }

  async getBotQrCode(
    botType = ILINK_DEFAULT_BOT_TYPE,
    baseUrl = ILINK_DEFAULT_BASE_URL,
  ): Promise<QRCodeResponse> {
    return this.getJson<QRCodeResponse>(
      baseUrl,
      `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(botType)}`,
      15_000,
    );
  }

  async getQrCodeStatus(
    qrcode: string,
    options: {
      baseUrl?: string;
      verifyCode?: string;
      timeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<QRStatusResponse> {
    const baseUrl = options.baseUrl || ILINK_DEFAULT_BASE_URL;
    let endpoint = `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`;
    if (options.verifyCode) {
      endpoint += `&verify_code=${encodeURIComponent(options.verifyCode)}`;
    }
    try {
      return await this.getJson<QRStatusResponse>(
        baseUrl,
        endpoint,
        options.timeoutMs ?? 35_000,
        options.signal,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.name === 'AbortError' &&
        !options.signal?.aborted
      ) {
        return {status: 'wait'};
      }
      throw error;
    }
  }

  async getUpdates(params: {
    baseUrl?: string;
    token: string;
    getUpdatesBuf: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<GetUpdatesResp> {
    const timeoutMs = params.timeoutMs ?? 35_000;
    try {
      return await this.postJson<GetUpdatesResp>(
        params.baseUrl || ILINK_DEFAULT_BASE_URL,
        'ilink/bot/getupdates',
        {get_updates_buf: params.getUpdatesBuf},
        {
          token: params.token,
          timeoutMs,
          signal: params.signal,
        },
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return {
          ret: 0,
          msgs: [],
          get_updates_buf: params.getUpdatesBuf,
        };
      }
      throw error;
    }
  }

  async sendTextMessage(params: {
    baseUrl?: string;
    token: string;
    toUserId: string;
    text: string;
    contextToken?: string;
    clientId?: string;
    timeoutMs?: number;
  }): Promise<SendMessageResp> {
    const clientId = params.clientId || `mp-weixin-${randomUUID()}`;
    const body: SendMessageReq = {
      msg: {
        from_user_id: '',
        to_user_id: params.toUserId,
        client_id: clientId,
        message_type: MessageType.BOT,
        message_state: MessageState.FINISH,
        item_list: params.text
          ? [{type: MessageItemType.TEXT, text_item: {text: params.text}}]
          : undefined,
        ...(params.contextToken ? {context_token: params.contextToken} : {}),
      },
    };
    const resp = await this.postJson<SendMessageResp>(
      params.baseUrl || ILINK_DEFAULT_BASE_URL,
      'ilink/bot/sendmessage',
      body as Record<string, unknown>,
      {
        token: params.token,
        timeoutMs: params.timeoutMs ?? 15_000,
      },
    );
    const rejection = resp.errcode || resp.ret;
    if (rejection) {
      throw new IlinkSendRejected(rejection);
    }
    return resp;
  }

  async getConfig(params: {
    baseUrl?: string;
    token: string;
    ilinkUserId: string;
    contextToken?: string;
  }): Promise<GetConfigResp> {
    return this.postJson<GetConfigResp>(
      params.baseUrl || ILINK_DEFAULT_BASE_URL,
      'ilink/bot/getconfig',
      {
        ilink_user_id: params.ilinkUserId,
        ...(params.contextToken ? {context_token: params.contextToken} : {}),
      },
      {token: params.token, timeoutMs: 10_000},
    );
  }

  async sendTyping(params: {
    baseUrl?: string;
    token: string;
    ilinkUserId: string;
    typingTicket: string;
    status: number;
  }): Promise<void> {
    await this.postJson<Record<string, unknown>>(
      params.baseUrl || ILINK_DEFAULT_BASE_URL,
      'ilink/bot/sendtyping',
      {
        ilink_user_id: params.ilinkUserId,
        typing_ticket: params.typingTicket,
        status: params.status,
      },
      {token: params.token, timeoutMs: 10_000},
    );
  }

  async notifyStart(baseUrl: string, token: string): Promise<void> {
    await this.postJson<Record<string, unknown>>(
      baseUrl || ILINK_DEFAULT_BASE_URL,
      'ilink/bot/msg/notifystart',
      {},
      {token, timeoutMs: 10_000},
    );
  }

  async notifyStop(baseUrl: string, token: string): Promise<void> {
    await this.postJson<Record<string, unknown>>(
      baseUrl || ILINK_DEFAULT_BASE_URL,
      'ilink/bot/msg/notifystop',
      {},
      {token, timeoutMs: 10_000},
    );
  }

  async downloadMedia(params: {
    cdnBaseUrl?: string;
    encryptQueryParam?: string;
    fullUrl?: string;
    aesKeyBase64?: string;
    hexAesKey?: string;
  }): Promise<Buffer> {
    const cdnBase = (params.cdnBaseUrl || ILINK_CDN_BASE_URL).replace(/\/+$/, '');
    const url = params.fullUrl
      ? params.fullUrl
      : params.encryptQueryParam
        ? `${cdnBase}/download?encrypted_query_param=${encodeURIComponent(params.encryptQueryParam)}`
        : '';
    if (!url) {
      throw new Error('Missing CDN download URL and encrypt_query_param.');
    }
    const res = await this.fetchImpl(url, {
      method: 'GET',
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      throw new Error(`iLink CDN download HTTP ${res.status}`);
    }
    const raw = Buffer.from(await res.arrayBuffer());
    if (params.aesKeyBase64 || params.hexAesKey) {
      const key = parseIlinkAesKey(params.aesKeyBase64 || '', params.hexAesKey);
      return decryptIlinkAesEcb(raw, key);
    }
    return raw;
  }
}
