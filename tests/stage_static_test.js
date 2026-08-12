const assert = require('assert');
const fs = require('fs');

const source = fs.readFileSync('electron/renderer/stage.ts', 'utf8');
const html = fs.readFileSync('electron/renderer/stage.html', 'utf8');
const css = fs.readFileSync('electron/renderer/stage.css', 'utf8');

// stage.js drives everything through the pure state machine
assert(source.includes('globalThis.StageState'));
assert(source.includes('transition(state, event)'));
assert(source.includes("dispatch({ type: 'WAKE'"));
assert(source.includes('prefers-reduced-motion'));
assert(source.includes('replaceChildren'));
assert(source.includes('textMeasure.measureText'));
assert(source.includes('anchor.choosePointerAnchor'));
assert(source.includes('anchor.chooseStablePanelPlacement'),
  'the process shell must freeze a complete placement instead of measuring each update');
assert(source.includes('element.dataset.placementMode = placement.mode'),
  'CSS motion must know whether the panel is outside the app or on a screen edge');
assert(!source.includes("if (answerShape.shape === 'deliver' && isUsableTargetRect(session.targetWindowRect))"),
  'inspect and deliver panels must not use different placement systems');
assert(!source.includes('animationDelay'));
assert(source.includes('GSAP'), 'must document the no-GSAP / vendor-later decision');
assert(!source.includes('innerHTML'));
assert(!source.includes("require("), 'renderer must not use node require');
assert(!source.includes('gsap.'), 'no GSAP dependency in the renderer');

// DOM contract: capsule, waveform bars, letter-fly transcript, shimmer,
// result/error surfaces — and nothing rendered while hidden.
assert(html.includes('id="stage"'));
assert(html.includes('data-state="hidden"'));
assert(html.includes('<main id="stage" class="stage-root" data-state="hidden" hidden'));
assert(html.includes('id="targeting-outline"'));
assert(html.includes('id="frozen-glow"'));
assert(html.includes('id="capsule"'));
assert(html.includes('id="voice-waveform"'));
assert(html.includes('<i></i><i></i><i></i>'));
assert(html.includes('id="capsule-input"'));
assert(html.includes('id="transcript"'));
assert(html.includes('id="processing-shimmer"'));
assert(html.includes('id="stage-result"'));
assert(html.includes('id="stage-thread"'),
  'results live inside a thread panel that keeps earlier turns on screen');
assert(html.includes('id="delivery-receipt"'));
assert(html.indexOf('id="delivery-receipt"') > html.indexOf('id="stage-thread"'),
  'the settled receipt must be a sibling after the fixed process shell');
assert(html.includes('id="stream-viewport"'));
assert(html.includes('id="stream-scroller"'));
const viewportIndex = html.indexOf('id="stream-viewport"');
const scrollerIndex = html.indexOf('id="stream-scroller"');
const resultIndex = html.indexOf('id="stage-result"');
assert(viewportIndex < scrollerIndex && scrollerIndex < resultIndex,
  'only the stream body may scroll; header and composer must stay mounted outside it');
const consentIndex = html.indexOf('id="capsule-consent"');
const followupIndex = html.indexOf('class="thread-bar"');
assert(resultIndex < consentIndex && consentIndex < followupIndex,
  'write-back approval must be the completion-card footer, not a detached capsule popover');
assert(html.includes('id="tpl-thread-turn"'),
  'each turn renders from one template: the ask above, its answer below');
assert(html.includes('id="thread-close"') && html.includes('id="thread-copy"'),
  'copy and close belong to the thread, not to every answer card');
assert(html.includes('id="stage-error"'));
assert(html.includes('src="../stage_state.js"'));
assert(html.includes('src="../stage_anchor.js"'));
assert(html.includes('src="../stage_stream_model.js"'));
assert(html.includes('Content-Security-Policy'));

// No legacy pill / lasso / reader / panel-rail markup on the stage
assert(!/pill/i.test(html));
assert(!/lasso/i.test(html));
assert(!html.includes('id="inline-action-rail"'));
assert(!html.includes('reader'));
assert(!html.includes('id="run"'));

// Visual contract: graphite surface, electric-blue accent, exact motion specs
assert(css.includes('#0E1116'));
assert(css.includes('--stage-electric-blue'));
assert(css.includes('1.5px solid var(--stage-electric-blue)'));
assert(css.includes('opacity 120ms'));
assert(css.includes('2px solid var(--stage-electric-blue)'));
assert(css.includes('2.4s'));
assert(css.includes('--stage-capsule-size: 40px'));
assert(css.includes('width: var(--capsule-width'));
assert(source.includes('capsuleMaxWidthDip'));
assert(css.includes('.fly-letter'));
assert(css.includes('.processing-shimmer'));
assert(css.includes('.voice-waveform'));
const processStart = css.indexOf('.processing-shimmer {');
const processEnd = css.indexOf(".stage-capsule[data-phase='processing']", processStart);
const processCss = css.slice(processStart, processEnd);
assert(processCss.includes('var(--stage-process-ink)'),
  'unknown progress must use the neutral process ink token');
assert(processCss.includes('.processing-shimmer::after'),
  'unknown progress must have one quiet activity dot');
assert(!processCss.includes('rgba(134, 239, 172'),
  'the disliked green/orange/pink/blue sweep must not return');
assert(!processCss.includes('filter: blur'),
  'transparent stage processing must not depend on a blurred rainbow layer');
assert(!css.includes('animation: stage-orbit-dot'),
  'the main process flow must use document rows, not an AI-style orbit indicator');
assert(css.includes(".stage-thread[data-side='left']"));
assert(css.includes(".stage-thread[data-side='right']"));
assert(css.includes('--stage-panel-reveal-ms: 360ms'));
assert(css.includes('scaleX(.045)'),
  'the process panel must open from a thin edge sliver, not pop in at full width');
assert(!css.includes('@keyframes stage-thread-finish'),
  'finishing may replace body content but must never scale the whole process shell');
assert(!css.includes(".stage-thread[data-width-tier='context']"));
assert(!css.includes(".stage-thread[data-width-tier='wide']"));
assert(!source.includes('completionWidthTier('),
  'answer length must never resize or re-anchor the process shell');
assert(!source.includes("threadPanel.dataset.phase = pending ? 'running' : failed ? 'failed' : 'finished'"),
  'the process shell must never morph into the final receipt');
const placeThreadStart = source.indexOf('function placeThreadSurface()');
const placeThreadEnd = source.indexOf('\n  function ', placeThreadStart + 1);
const placeThreadSource = source.slice(placeThreadStart, placeThreadEnd);
assert(!placeThreadSource.includes('threadPanel.getBoundingClientRect()'),
  'process placement must use role geometry, never a live content measurement');
assert(source.includes("element.style.setProperty('--stage-thread-width'"));
assert(source.includes("element.style.setProperty('--stage-thread-height'"));
assert(source.includes('streamModel.pageForSteps('));
assert(source.includes('streamModel.rowsForPage('));
assert(source.includes("page.className = 'stream-page'"));
assert(source.includes("row.className = 'stream-action-row'"));
assert(source.includes("fact.className = 'stream-fact-row'"));
assert(source.includes("verified.className = 'stream-verified'"));
assert(!source.includes('syncWaitClock('),
  'the main process flow must not grow around a running seconds chip');
assert(source.includes("streamViewport.dataset.page = 'refreshing'"));
assert(source.includes('container.replaceChildren();'));
assert(source.includes('requestAnimationFrame(paintPage)'));
assert.match(css, /\.stream-viewport\s*\{[^}]*min-height:\s*0[^}]*overflow:\s*hidden/s);
assert.match(css, /\.stream-scroller\s*\{[^}]*height:\s*100%[^}]*overflow-y:\s*auto/s);
assert(css.includes(".stream-viewport[data-page='refreshing']"));
assert(css.includes('.stream-action-row'));
assert(css.includes('.stream-fact-row'));
assert(css.includes('.stream-verified'));
assert(css.includes('translateY(6px)'));
assert(source.includes('threadPanel.dataset.turnCount = String(turns.length)'));
assert(source.includes("deliveryReceipt.dataset.consent = want ? 'true' : 'false'"),
  'the receipt must expose whether its approval footer is active');
assert(!source.includes('consentBox.style.left ='),
  'approval is part of the completion card and must not be positioned as a detached popover');
assert(!source.includes('consentBox.style.top ='),
  'approval is part of the completion card and must not be positioned as a detached popover');
assert(source.includes("threadPanel.dataset.phase = 'running'"));
assert(source.includes("receiptEyebrowText.textContent = failed ? 'NEEDS ATTENTION' : 'TASK FINISHED'"));
assert(source.includes("failed ? '#ic-warn' : '#ic-check'"),
  'a failed receipt must not reuse the finished checkmark');
assert(source.includes("capsuleInput.placeholder = name === 'processing' ? '正在处理…'"),
  'the neutral processing capsule must state what it is doing');
assert(source.includes("const resultOwnsComposer = (name === 'result' || name === 'error')"),
  'a settled card must own follow-up and approval instead of leaving a duplicate capsule beside it');
assert(css.includes('@media (prefers-reduced-motion: reduce)'));
const reducedMotionCss = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
assert(reducedMotionCss.includes('.processing-shimmer::after'),
  'the activity dot must stop pulsing when reduced motion is requested');
assert(!/gsap/i.test(css));
// Capsule placement contract: anchor once next to the selection, never
// drift afterwards, and let the user drag the bubble to a new spot.
assert(source.includes('if (session.capsulePlaced || session.capsuleDragged) return;'),
  'capsule must anchor exactly once per session');
assert(source.includes('session.capsuleDragged = true;'),
  'dragging the capsule must lock it in place');
assert(source.includes('capsuleDrag = { startX: x, startY: y'),
  'pointer press on the capsule body must begin a drag');
assert(source.includes("surfaceDrag = { element: threadPanel"),
  'pointer press on the thread panel must begin a drag');
assert(source.includes('session.panelPlacement = Object.freeze({'),
  'a dragged stream shell must replace the frozen rectangle explicitly');

// Demo 7 capsule contract: voice state drives motion, text never shows the
// waveform, and answer cards grow from the same stable capsule anchor.
assert(source.includes('capsule.dataset.voiceState = session.voiceState'));
assert(source.includes('placeThreadSurface()'),
  'processing and result must share the edge-aware surface placement');
assert(!source.includes('anchorThreadToCapsule()'),
  'the old composer-owned placement concept must not return');
assert(source.includes("if (name === 'processing' || name === 'result' || name === 'error') capsuleInput.value = '';"),
  'a submitted question moves into the thread, leaving an empty composer');
assert(!source.includes('renderResultToolbar'),
  'the per-answer toolbar is replaced by the thread bar');

// 答案的版式（含 markdown 子集）现在由共享的 renderer/card_render.js 出，
// 舞台只负责把卡片挂上去。守卫跟着能力一起搬家，不是取消：
// - 舞台必须走共享渲染器，不许自己再长一套模板
// - 那份渲染器必须仍然渲 markdown，并且同样不许碰 innerHTML
const cardRender = fs.readFileSync('electron/renderer/card_render.ts', 'utf8');
assert(source.includes("renderCard(card, { density: 'capsule' })"),
  'the capsule must render the shared card, not a capsule-only template');
assert(cardRender.includes('function markdown('),
  'answers still render the markdown subset, just from the shared renderer now');
assert(!/\.innerHTML\s*=/.test(cardRender),
  'the shared renderer builds nodes; escaping must stay structural');
assert(html.includes('card_render.js') && html.includes('../cards.js'),
  'the capsule has to actually load the shared card contract and renderer');
assert(css.includes(".stage-capsule[data-mode='text'] .voice-waveform"));
assert(css.includes('.stage-capsule.is-exiting'));
assert(css.includes('@keyframes stage-result-expand'));
assert.match(css, /\.stage-root \[hidden\]\s*\{\s*display:\s*none\s*!important;/,
  'hidden stage children must never leak through component display rules');

console.log('stage static test ok');
