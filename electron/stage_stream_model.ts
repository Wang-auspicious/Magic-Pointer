(() => {
type UnknownRecord = Record<string, unknown>;

const FRESH_PHASES = new Set([
  'enrich_screen_region',
  'route_recipe',
  'model_request',
  'model_response',
  'action_planned',
  'action_executed',
  'verify',
  'total',
]);

function phaseOf(step: UnknownRecord | null | undefined): string {
  return String(step?.phase || '').trim();
}

function normalizedSteps(steps: unknown): UnknownRecord[] {
  return Array.isArray(steps)
    ? steps.filter((step): step is UnknownRecord => Boolean(step && typeof step === 'object'))
    : [];
}

function pageForSteps(steps: unknown): 'project-memory' | 'fresh-verification' | 'verified' {
  const phases = normalizedSteps(steps).map(phaseOf);
  if (phases.includes('verify') || phases.includes('total')) return 'verified';
  return phases.some((phase) => FRESH_PHASES.has(phase))
    ? 'fresh-verification'
    : 'project-memory';
}

function rowsForPage(steps: unknown): UnknownRecord[] {
  const rows = normalizedSteps(steps);
  const page = pageForSteps(rows);
  return page === 'project-memory'
    ? rows.filter((step) => !FRESH_PHASES.has(phaseOf(step)))
    : rows.filter((step) => FRESH_PHASES.has(phaseOf(step)));
}

const StageStreamModel = Object.freeze({
  FRESH_PHASES,
  pageForSteps,
  rowsForPage,
});

if (typeof module !== 'undefined' && module.exports) module.exports = StageStreamModel;
if (typeof globalThis !== 'undefined') {
  (globalThis as typeof globalThis & { StageStreamModel?: typeof StageStreamModel })
    .StageStreamModel = StageStreamModel;
}
})();
