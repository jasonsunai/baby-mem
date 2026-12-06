type RefreshHandlers = {
  refreshDates: (babySpaceId: string, dates: string[]) => Promise<void> | void;
  refreshHome: (babySpaceId: string) => Promise<void> | void;
  onSettled?: (result: { dates: PromiseSettledResult<void>; home: PromiseSettledResult<void> }) => void;
};

type SpaceRefreshState = {
  dates: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
  inFlight: boolean;
  dirty: boolean;
  handlers: RefreshHandlers;
};

type PostWriteRefreshCoordinator = {
  delayMs: number;
  spaces: Map<string, SpaceRefreshState>;
};

function createPostWriteRefreshCoordinator(options: { delayMs?: number } = {}): PostWriteRefreshCoordinator {
  return { delayMs: Math.max(0, Number(options.delayMs ?? 300)), spaces: new Map() };
}

function runBatch(coordinator: PostWriteRefreshCoordinator, babySpaceId: string, state: SpaceRefreshState) {
  if (coordinator.spaces.get(babySpaceId) !== state || state.inFlight) return;
  state.timer = undefined;
  const dates = Array.from(state.dates).sort();
  state.dates.clear();
  state.dirty = false;
  state.inFlight = true;
  const handlers = state.handlers;
  const dateRefresh = dates.length ? Promise.resolve().then(() => handlers.refreshDates(babySpaceId, dates)) : Promise.resolve();
  const homeRefresh = Promise.resolve().then(() => handlers.refreshHome(babySpaceId));
  Promise.allSettled([dateRefresh, homeRefresh]).then(([datesResult, homeResult]) => {
    if (coordinator.spaces.get(babySpaceId) !== state) return;
    state.handlers.onSettled?.({ dates: datesResult, home: homeResult });
  }).finally(() => {
    if (coordinator.spaces.get(babySpaceId) !== state) return;
    state.inFlight = false;
    if (state.dirty || state.dates.size) runBatch(coordinator, babySpaceId, state);
  });
}

function schedulePostWriteRefresh(
  coordinator: PostWriteRefreshCoordinator,
  babySpaceId: string,
  dates: string[],
  handlers: RefreshHandlers
) {
  if (!babySpaceId) return;
  let state = coordinator.spaces.get(babySpaceId);
  if (!state) {
    state = { dates: new Set(), inFlight: false, dirty: false, handlers };
    coordinator.spaces.set(babySpaceId, state);
  }
  state.handlers = handlers;
  for (const date of dates || []) if (date) state.dates.add(date);
  if (state.inFlight) {
    state.dirty = true;
    return;
  }
  if (state.timer) return;
  state.timer = setTimeout(() => runBatch(coordinator, babySpaceId, state!), coordinator.delayMs);
}

function resetPostWriteRefreshCoordinator(coordinator: PostWriteRefreshCoordinator, babySpaceId?: string) {
  const states = babySpaceId
    ? [[babySpaceId, coordinator.spaces.get(babySpaceId)] as const]
    : Array.from(coordinator.spaces.entries());
  for (const [id, state] of states) {
    if (!state) continue;
    if (state.timer) clearTimeout(state.timer);
    coordinator.spaces.delete(id);
  }
}

module.exports = {
  createPostWriteRefreshCoordinator,
  resetPostWriteRefreshCoordinator,
  schedulePostWriteRefresh
};
