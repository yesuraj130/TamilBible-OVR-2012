// ===========================================================================
// Shared Dialog Back-Gesture Stack Manager (matching VerseViewServer)
// Intercepts browser / mobile Back gestures to close open dialogs one layer
// at a time instead of navigating away from the current page.
// ===========================================================================
(function () {
  if (window.DialogBackManager) return;

  const sessionId = `vv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  let tokenSeq = 0;
  const entries = [];
  let queuedBackSteps = 0;
  let flushScheduled = false;
  let pendingProgrammaticPops = 0;

  function buildHistoryState(entry) {
    const current = (window.history.state && typeof window.history.state === 'object')
      ? window.history.state
      : {};
    return {
      ...current,
      __vvDialogBack: {
        sessionId,
        token: entry.token,
        id: entry.id
      }
    };
  }

  function scheduleBackFlush() {
    if (flushScheduled) return;
    flushScheduled = true;
    const run = () => {
      flushScheduled = false;
      const steps = queuedBackSteps;
      queuedBackSteps = 0;
      if (steps > 0) {
        pendingProgrammaticPops += 1;
        try {
          window.history.go(-steps);
        } catch {
          pendingProgrammaticPops = Math.max(0, pendingProgrammaticPops - 1);
        }
      }
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(run);
    } else {
      Promise.resolve().then(run);
    }
  }

  function push(id, onBack) {
    if (!id) return;
    const existing = entries.find((e) => e.id === id);
    if (existing) {
      existing.onBack = onBack;
      return;
    }
    const entry = {
      id,
      onBack,
      token: ++tokenSeq
    };
    entries.push(entry);
    try {
      if (queuedBackSteps > 0) {
        queuedBackSteps -= 1;
        window.history.replaceState(buildHistoryState(entry), '');
      } else {
        window.history.pushState(buildHistoryState(entry), '');
      }
    } catch {
      // Ignore History API restrictions in sandboxed environments
    }
  }

  function pop(id) {
    if (!id) return;
    const idx = entries.findIndex((e) => e.id === id);
    if (idx === -1) return;
    entries.splice(idx, 1);
    queuedBackSteps += 1;
    scheduleBackFlush();
  }

  function has(id) {
    return entries.some((e) => e.id === id);
  }

  window.addEventListener('popstate', () => {
    if (pendingProgrammaticPops > 0) {
      pendingProgrammaticPops -= 1;
      return;
    }
    if (entries.length === 0) return;
    const top = entries.pop();
    if (!top) return;
    const keepOpen = () => {
      push(top.id, top.onBack);
    };
    if (typeof top.onBack === 'function') {
      top.onBack(keepOpen);
    }
  });

  window.DialogBackManager = {
    push,
    pop,
    has
  };
})();
