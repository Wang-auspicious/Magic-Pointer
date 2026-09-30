/*
 * Display contracts for rich Runtime results.
 *
 * The Runtime is the source of truth for these cards. The renderer deliberately
 * does not infer a map, shopping result, image gallery, or step guide from
 * markdown text: a card exists only when the persisted displayContent payload
 * carries an explicit kind and real source references.
 */

export type ChatDisplayKind =
  | 'images'
  | 'map'
  | 'products'
  | 'table'
  | 'embed'
  | 'guide';

export interface ChatDisplaySource {
  id: string;
  label: string;
  app?: string;
  url?: string;
  capturedAt?: number;
}

export interface ChatDisplayImage {
  src: string;
  alt?: string;
  href?: string;
  sourceId?: string;
}

export interface ChatDisplayProduct {
  name: string;
  url?: string;
  image?: string;
  price?: string;
  sourceId?: string;
}

export interface ChatDisplayGuideStep {
  title: string;
  body?: string;
  sourceId?: string;
  sourceUrl?: string;
  action?: {label: string; url?: string};
}

export interface ChatDisplayContent {
  id: string;
  kind: ChatDisplayKind;
  title: string;
  subtitle?: string;
  sources: ChatDisplaySource[];
  images?: ChatDisplayImage[];
  query?: string;
  provider?: string;
  embedUrl?: string;
  columns?: string[];
  rows?: string[][];
  products?: ChatDisplayProduct[];
  steps?: ChatDisplayGuideStep[];
}

export interface ChatResultFile {
  path: string;
  artifactId?: string;
  name?: string;
  title?: string;
  mime?: string;
  size?: number;
  verification?: string;
  added?: number;
  removed?: number;
  preview?: {text: string; language?: string};
}

interface ResultsNode {
  appendChild(child: unknown): unknown;
  setAttribute(name: string, value: string): void;
  className?: string;
}

type ResultChild = ResultsNode | Text | string | null | undefined | false;

const RESULT_DOCUMENT =
  typeof document !== 'undefined' ? document : null;

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  children: ResultChild[] = [],
): HTMLElementTagNameMap[K] {
  const initialChildren = [...children];
  const shimChildren: ResultChild[] = [];
  const result = RESULT_DOCUMENT
    ? RESULT_DOCUMENT.createElement(tag)
    : ({
        appendChild(child: unknown) {
          shimChildren.push(child as ResultChild);
          return child;
        },
        append(...items: unknown[]) {
          for (const item of items) {
            shimChildren.push(item as ResultChild);
          }
        },
        setAttribute() {},
        get outerHTML() {
          return `<${tag}>${shimChildren
            .map(child =>
              typeof child === 'string'
                ? child
                : (child as {outerHTML?: string}).outerHTML || '',
            )
            .join('')}</${tag}>`;
        },
      } as unknown as HTMLElementTagNameMap[K]);
  if (className && 'className' in result) {
    (result as HTMLElement).className = className;
  }
  for (const child of initialChildren) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (RESULT_DOCUMENT) {
      result.appendChild(
        (typeof child === 'string'
          ? RESULT_DOCUMENT.createTextNode(child)
          : child) as unknown as Node,
      );
    } else {
      result.appendChild(child as unknown as Node);
    }
  }
  return result;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '');
}

function safeUrl(value: unknown): string {
  const candidate = text(value).trim();
  return /^(https?:\/\/|file:\/\/|data:image\/(?:png|jpe?g|gif|webp);base64,)/i.test(
    candidate,
  )
    ? candidate
    : '';
}

function sourceButton(source: ChatDisplaySource): HTMLButtonElement | null {
  if (!source.id && !source.url) {
    return null;
  }
  const button = node('button', 'mp-chat-result-source', [
    source.app ? `${source.app} · ` : '',
    source.label || source.id,
  ]) as HTMLButtonElement;
  button.type = 'button';
  button.setAttribute('data-mp-chat-act', 'open-result-source');
  button.setAttribute('data-source-id', source.id);
  if (source.url) {
    button.setAttribute('data-source-url', safeUrl(source.url));
  }
  return button;
}

function sourceRow(sources: ChatDisplaySource[]): HTMLElement | null {
  const usable = sources.filter(source => source.id || source.url);
  if (!usable.length) {
    return null;
  }
  return node(
    'div',
    'mp-chat-result-sources',
    usable.map(source => sourceButton(source)),
  );
}

function resultHeader(content: ChatDisplayContent): HTMLElement {
  return node('header', 'mp-chat-result-head', [
    node('div', 'mp-chat-result-title', [content.title]),
    content.subtitle ? node('div', 'mp-chat-result-subtitle', [content.subtitle]) : null,
    sourceRow(content.sources),
  ]);
}

function imageResult(content: ChatDisplayContent): HTMLElement {
  const items = (content.images ?? []).filter(image => safeUrl(image.src));
  const grid = node('div', 'mp-chat-result-image-grid');
  grid.setAttribute('data-count', String(items.length));
  for (const image of items) {
    const figure = node('figure', 'mp-chat-result-image');
    const imageNode = node('img', '', []) as HTMLImageElement;
    imageNode.src = safeUrl(image.src);
    imageNode.alt = text(image.alt || content.title || 'Result image');
    imageNode.loading = 'lazy';
    if (image.href && safeUrl(image.href)) {
      const link = node('a', 'mp-chat-result-image-link', [imageNode]) as HTMLAnchorElement;
      link.href = safeUrl(image.href);
      link.target = '_blank';
      link.rel = 'noreferrer';
      figure.appendChild(link);
    } else {
      figure.appendChild(imageNode);
    }
    if (image.alt) {
      figure.appendChild(node('figcaption', '', [image.alt]));
    }
    grid.appendChild(figure);
  }
  return grid;
}

function mapResult(content: ChatDisplayContent): HTMLElement {
  const root = node('div', 'mp-chat-result-map');
  if (content.query) {
    root.appendChild(node('div', 'mp-chat-result-map-query', [content.query]));
  }
  const url = safeUrl(content.embedUrl);
  if (url) {
    const frame = node('iframe', 'mp-chat-result-embed-frame', []) as HTMLIFrameElement;
    frame.src = url;
    frame.title = content.title || 'Map result';
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-forms allow-popups allow-same-origin',
    );
    root.appendChild(frame);
  } else {
    root.appendChild(
      node('p', 'mp-chat-result-unavailable', [
        content.provider
          ? `${content.provider} returned no embeddable map.`
          : 'The source returned no embeddable map.',
      ]),
    );
  }
  return root;
}

function productResult(content: ChatDisplayContent): HTMLElement {
  const list = node('div', 'mp-chat-result-products');
  const embedUrl = safeUrl(content.embedUrl);
  if (embedUrl) {
    const frame = node('iframe', 'mp-chat-result-embed-frame', []) as HTMLIFrameElement;
    frame.src = embedUrl;
    frame.title = content.title || 'Product result';
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-forms allow-popups allow-same-origin',
    );
    list.appendChild(frame);
  }
  for (const product of content.products ?? []) {
    const row = node('article', 'mp-chat-result-product');
    const image = safeUrl(product.image);
    if (image) {
      const imageNode = node('img', '', []) as HTMLImageElement;
      imageNode.src = image;
      imageNode.alt = product.name;
      imageNode.loading = 'lazy';
      row.appendChild(imageNode);
    }
    const copy = node('div', 'mp-chat-result-product-copy', [
      node('div', 'mp-chat-result-product-name', [product.name]),
      product.price ? node('div', 'mp-chat-result-product-price', [product.price]) : null,
    ]);
    row.appendChild(copy);
    if (product.url && safeUrl(product.url)) {
      const open = node('a', 'mp-chat-result-open', ['Open source']) as HTMLAnchorElement;
      open.href = safeUrl(product.url);
      open.target = '_blank';
      open.rel = 'noreferrer';
      row.appendChild(open);
    }
    list.appendChild(row);
  }
  return list;
}

function tableResult(content: ChatDisplayContent): HTMLElement {
  const table = node('table', 'mp-chat-result-table');
  if (content.columns?.length) {
    const head = node('thead');
    const row = node('tr');
    for (const column of content.columns) {
      row.appendChild(node('th', '', [column]));
    }
    head.appendChild(row);
    table.appendChild(head);
  }
  const body = node('tbody');
  for (const values of content.rows ?? []) {
    const row = node('tr');
    for (const value of values) {
      row.appendChild(node('td', '', [value]));
    }
    body.appendChild(row);
  }
  table.appendChild(body);
  return table;
}

function guideStepNode(step: ChatDisplayGuideStep, index: number): HTMLElement {
  const item = node('article', 'mp-chat-result-guide-step');
  item.appendChild(node('span', 'mp-chat-result-guide-index', [String(index + 1)]));
  const copy = node('div', 'mp-chat-result-guide-copy', [
    node('strong', '', [step.title]),
    step.body ? node('p', '', [step.body]) : null,
  ]);
  const url = safeUrl(step.action?.url || step.sourceUrl);
  if (url) {
    const action = node('button', 'mp-chat-result-guide-action', [
      step.action?.label || 'Open source',
    ]) as HTMLButtonElement;
    action.type = 'button';
    action.setAttribute('data-mp-chat-act', 'open-result-source');
    action.setAttribute('data-source-id', step.sourceId || '');
    action.setAttribute('data-source-url', url);
    copy.appendChild(action);
  }
  item.appendChild(copy);
  return item;
}

function paintGuide(
  root: HTMLElement,
  steps: ChatDisplayGuideStep[],
  current: number,
  showAll: boolean,
): void {
  root.replaceChildren();
  const body = node('div', 'mp-chat-result-guide-body');
  if (showAll) {
    const list = node('div', 'mp-chat-result-guide');
    steps.forEach((step, index) => list.appendChild(guideStepNode(step, index)));
    body.appendChild(list);
  } else if (steps[current]) {
    body.appendChild(guideStepNode(steps[current], current));
  }
  const navigation = node('footer', 'mp-chat-result-guide-nav');
  steps.forEach((_step, index) => {
    const dot = node(
      'button',
      `mp-chat-result-guide-dot${index === current && !showAll ? ' is-current' : ''}`,
      [String(index + 1)],
    ) as HTMLButtonElement;
    dot.type = 'button';
    dot.setAttribute('data-guide-action', 'step');
    dot.setAttribute('data-guide-index', String(index));
    dot.setAttribute('aria-label', `Show step ${index + 1}`);
    navigation.appendChild(dot);
  });
  const all = node('button', 'mp-chat-result-guide-all', [
    showAll ? 'Show current step' : 'View all steps',
  ]) as HTMLButtonElement;
  all.type = 'button';
  all.setAttribute('data-guide-action', 'all');
  navigation.appendChild(all);
  if (!showAll && current < steps.length - 1) {
    const next = node('button', 'mp-chat-result-guide-next', ['Next']) as HTMLButtonElement;
    next.type = 'button';
    next.setAttribute('data-guide-action', 'next');
    navigation.appendChild(next);
  }
  root.append(body, navigation);
}

function guideResult(content: ChatDisplayContent): HTMLElement {
  const root = node('section', 'mp-chat-result-guide-card');
  const steps = (content.steps ?? []).filter(step => step && step.title);
  if (!RESULT_DOCUMENT) {
    const fallback = node('div', 'mp-chat-result-guide');
    steps.forEach((step, index) => fallback.appendChild(guideStepNode(step, index)));
    root.appendChild(fallback);
    return root;
  }
  paintGuide(root, steps, 0, false);
  root.addEventListener('click', event => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-guide-action]',
      );
      if (!target) {
        return;
      }
      const action = target.getAttribute('data-guide-action');
      const current = Number(root.dataset.guideIndex || 0);
      const showAll = root.dataset.guideAll === 'true';
      if (action === 'all') {
        root.dataset.guideAll = showAll ? 'false' : 'true';
        paintGuide(root, steps, current, !showAll);
      } else if (action === 'next' && current < steps.length - 1) {
        root.dataset.guideIndex = String(current + 1);
        paintGuide(root, steps, current + 1, false);
      } else if (action === 'step') {
        const index = Number(target.getAttribute('data-guide-index'));
        if (Number.isInteger(index) && index >= 0 && index < steps.length) {
          root.dataset.guideIndex = String(index);
          root.dataset.guideAll = 'false';
          paintGuide(root, steps, index, false);
        }
      }
  });
  return root;
}

function displayBody(content: ChatDisplayContent): HTMLElement {
  switch (content.kind) {
    case 'images':
      return imageResult(content);
    case 'map':
      return mapResult(content);
    case 'products':
      return productResult(content);
    case 'table':
      return tableResult(content);
    case 'guide':
      return guideResult(content);
    case 'embed': {
      const url = safeUrl(content.embedUrl);
      if (!url) {
        return node('p', 'mp-chat-result-unavailable', ['The source returned no embeddable view.']);
      }
      const frame = node('iframe', 'mp-chat-result-embed-frame', []) as HTMLIFrameElement;
      frame.src = url;
      frame.title = content.title || 'Embedded result';
      frame.loading = 'lazy';
      frame.referrerPolicy = 'no-referrer';
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-forms allow-popups allow-same-origin',
    );
      return frame;
    }
  }
}

function fileCard(file: ChatResultFile): HTMLElement {
  const title = text(file.title || file.name || file.path.split(/[\\/]/).pop() || file.path);
  const row = node('article', 'mp-chat-result-file');
  const icon = node('span', 'mp-chat-result-file-icon', ['↗']);
  const copy = node('div', 'mp-chat-result-file-copy', [
    node('strong', '', [title]),
    node('span', 'mp-chat-result-file-path', [file.path]),
    file.verification ? node('span', 'mp-chat-result-file-verified', [file.verification]) : null,
  ]);
  const meta = node('span', 'mp-chat-result-file-diff', [
    file.added ? `+${file.added}` : '',
    file.removed ? `-${file.removed}` : '',
  ]);
  const open = node('button', 'mp-chat-result-open', ['Open']) as HTMLButtonElement;
  open.type = 'button';
  open.setAttribute('data-mp-chat-act', 'open-result-file');
  open.setAttribute('data-result-file-path', file.path);
  if (file.artifactId) {
    open.setAttribute('data-result-artifact-id', text(file.artifactId));
  }
  const folder = node('button', 'mp-chat-result-open is-secondary', ['Folder']) as HTMLButtonElement;
  folder.type = 'button';
  folder.setAttribute('data-mp-chat-act', 'open-result-file');
  folder.setAttribute('data-result-file-path', file.path);
  folder.setAttribute('data-result-file-action', 'folder');
  if (file.artifactId) {
    folder.setAttribute('data-result-artifact-id', text(file.artifactId));
  }
  row.append(icon, copy, meta, open, folder);
  if (file.preview?.text) {
    const preview = node('pre', 'mp-chat-result-file-preview', [file.preview.text]);
    preview.setAttribute('data-language', file.preview.language || 'text');
    row.appendChild(preview);
  }
  return row;
}

function render(
  displayContent: ChatDisplayContent[] | undefined,
  files: ChatResultFile[] | undefined,
): HTMLElement | null {
  const contents = (displayContent ?? []).filter(
    item =>
      item &&
      item.id &&
      item.title &&
      item.kind &&
      Array.isArray(item.sources) &&
      item.sources.some(source => source && (source.id || source.url)),
  );
  const resultFiles = (files ?? []).filter(file => file && text(file.path).trim());
  if (!contents.length && !resultFiles.length) {
    return null;
  }
  const root = node('section', 'mp-chat-results');
  for (const content of contents) {
    const card = node('article', 'mp-chat-result-card');
    card.setAttribute('data-result-kind', content.kind);
    card.append(resultHeader(content), displayBody(content));
    root.appendChild(card);
  }
  if (resultFiles.length) {
    const files = node('section', 'mp-chat-result-files');
    files.appendChild(node('h3', 'mp-chat-result-files-title', ['Files created or changed']));
    for (const file of resultFiles) {
      files.appendChild(fileCard(file));
    }
    root.appendChild(files);
  }
  return root;
}

const ChatResults = {render};
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatResults;
}
if (typeof globalThis !== 'undefined') {
  (globalThis as typeof globalThis & {ChatResults?: typeof ChatResults}).ChatResults = ChatResults;
}
