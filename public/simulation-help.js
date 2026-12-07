// Hover or focus previews the explanation. A tap on the adjacent information
// button pins it without intercepting the link that switches to the simulation.

export function mountSimulationHelp() {
  const tab = document.getElementById('simulationTab');
  const button = document.getElementById('simulationHelp');
  const link = document.getElementById('simulationLink');
  const tip = document.getElementById('simulationTip');
  if (!tab || !button || !link || !tip) return;

  const events = new AbortController();
  const options = { signal: events.signal };
  let pinned = false;
  let keyboardFocus = false;
  let hovering = false;

  function show() {
    tip.hidden = false;
    button.setAttribute('aria-expanded', 'true');
  }

  function dismiss() {
    pinned = false;
    keyboardFocus = false;
    tip.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
  tab.addEventListener(
    'pointerenter',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      hovering = true;
      show();
    },
    options,
  );
  tab.addEventListener(
    'pointerleave',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      hovering = false;
      if (!pinned && !keyboardFocus) dismiss();
    },
    options,
  );
  tab.addEventListener(
    'focusin',
    (e) => {
      keyboardFocus = e.target instanceof HTMLElement && e.target.matches(':focus-visible');
      if (keyboardFocus) show();
    },
    options,
  );
  tab.addEventListener(
    'focusout',
    (e) => {
      if (e.relatedTarget instanceof Node && tab.contains(e.relatedTarget)) return;
      keyboardFocus = false;
      if (!hovering || pinned) dismiss();
    },
    options,
  );
  button.addEventListener(
    'click',
    () => {
      if (pinned) return dismiss();
      pinned = true;
      show();
    },
    options,
  );
  link.addEventListener('click', dismiss, options);
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target instanceof Node && !tab.contains(e.target)) dismiss();
    },
    { ...options, capture: true },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !tip.hidden) {
        e.stopPropagation();
        dismiss();
      }
    },
    { ...options, capture: true },
  );
  return () => events.abort();
}
