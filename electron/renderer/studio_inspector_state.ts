'use strict';

interface InspectorState {
  open: boolean;
  maximized: boolean;
  width: number;
  previousWidth: number;
  tab: string;
}

type InspectorAction =
  | { type: 'open'; tab?: string; width?: number }
  | { type: 'close' }
  | { type: 'maximize' }
  | { type: 'restore' }
  | { type: 'toggle_maximize' }
  | { type: 'resize'; width: number }
  | { type: 'tab'; tab: string };

const INSPECTOR_MIN_WIDTH = 420;
const INSPECTOR_MAX_WIDTH = 760;
const PRIMARY_MIN_WIDTH = 420;
const GAP_WIDTH = 8;

function clampInspectorWidth(width: number, windowWidth: number): number {
  const maxAvailable = Math.min(INSPECTOR_MAX_WIDTH, windowWidth - PRIMARY_MIN_WIDTH - GAP_WIDTH);
  const min = INSPECTOR_MIN_WIDTH;
  if (maxAvailable < min) return min;
  return Math.max(min, Math.min(width, maxAvailable));
}

function reduceInspectorState(
  state: InspectorState,
  action: InspectorAction,
): InspectorState {
  switch (action.type) {
    case 'open':
      return {
        ...state,
        open: true,
        tab: action.tab || state.tab,
        width: action.width ? action.width : state.width,
        previousWidth: action.width ? action.width : state.previousWidth,
      };
    case 'close':
      return {
        ...state,
        open: false,
        maximized: false,
      };
    case 'maximize':
      return {
        ...state,
        maximized: true,
        previousWidth: state.width,
      };
    case 'restore':
      return {
        ...state,
        maximized: false,
        width: state.previousWidth || state.width,
      };
    case 'toggle_maximize':
      if (state.maximized) {
        return {
          ...state,
          maximized: false,
          width: state.previousWidth || state.width,
        };
      }
      return {
        ...state,
        maximized: true,
        previousWidth: state.width,
      };
    case 'resize':
      return {
        ...state,
        width: action.width,
        previousWidth: action.width,
      };
    case 'tab':
      return {
        ...state,
        tab: action.tab,
      };
    default:
      return state;
  }
}

const StudioInspectorStateModule = {
  clampInspectorWidth,
  reduceInspectorState,
  INSPECTOR_MIN_WIDTH,
  INSPECTOR_MAX_WIDTH,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = StudioInspectorStateModule;
}
if (typeof globalThis !== 'undefined') {
  (globalThis as typeof globalThis & { StudioInspectorState?: typeof StudioInspectorStateModule }).StudioInspectorState = StudioInspectorStateModule;
}
