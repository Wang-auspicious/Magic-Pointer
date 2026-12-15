declare global {
  var MenuAim: {
    track(anchor: HTMLElement, panel: HTMLElement): void;
    crossing(panel?: HTMLElement): boolean;
    onExit(panel: HTMLElement, close: () => void): void;
  };
}

(() => {
  type Point = {x: number; y: number};
  let route: {anchor: HTMLElement; panel: HTMLElement; origin: Point; last: number} | undefined;
  let pointer: Point = {x: 0, y: 0};
  let inside = false;

  function crossing(panel?: HTMLElement): boolean {
    if (!route || (panel && panel !== route.panel) ||
        !route.panel.isConnected || route.panel.hidden || performance.now() - route.last > 440) {
      return false;
    }
    return inside;
  }

  function track(anchor: HTMLElement, panel: HTMLElement): void {
    route = {anchor, panel, origin: pointer, last: performance.now()};
    inside = false;
  }

  function onExit(panel: HTMLElement, close: () => void): void {
    const check = () => {
      if (!panel.isConnected || panel.hidden || panel.matches(':hover')) {
        return;
      }
      if (crossing(panel)) {
        window.setTimeout(check, 80);
      } else {
        close();
      }
    };
    window.setTimeout(check, 100);
  }

  // Project the pointer's path onto the near edge of the child menu.
  document.addEventListener('pointermove', event => {
    const previous = pointer;
    pointer = {x: event.clientX, y: event.clientY};
    inside = false;
    if (!route || !route.panel.isConnected || route.panel.hidden) {
      route = undefined;
      return;
    }
    const {anchor, panel, origin} = route;
    if (panel.contains(event.target as Node)) {
      return;
    }
    if (anchor.contains(event.target as Node)) {
      route.origin = pointer;
      route.last = performance.now();
      return;
    }
    const box = panel.getBoundingClientRect();
    const edge = origin.x < box.left ? box.left : box.right;
    const distance = edge - origin.x;
    const fraction = (pointer.x - origin.x) / distance;
    if (fraction <= 0 || fraction > 1 || (pointer.x - previous.x) * distance < 0) {
      return;
    }
    const top = origin.y + fraction * (box.top - origin.y);
    const bottom = origin.y + fraction * (box.bottom - origin.y);
    inside = pointer.y >= top - 9 && pointer.y <= bottom + 9;
    if (inside && previous.x !== pointer.x) {
      route.last = performance.now();
    }
  }, {capture: true, passive: true});

  globalThis.MenuAim = {track, crossing, onExit};
})();
