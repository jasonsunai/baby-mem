type DateRefreshCoordinator = {
  generation: number;
  nextSeq: number;
  babySpaceId: string;
  latestSeqByDate: Map<string, number>;
};

type DateRefreshToken = {
  generation: number;
  seq: number;
  babySpaceId: string;
  dates: string[];
};

function createDateRefreshCoordinator(): DateRefreshCoordinator {
  return { generation: 0, nextSeq: 0, babySpaceId: "", latestSeqByDate: new Map() };
}

function resetDateRefreshCoordinator(coordinator: DateRefreshCoordinator, babySpaceId = "") {
  coordinator.generation += 1;
  coordinator.babySpaceId = babySpaceId;
  coordinator.latestSeqByDate.clear();
}

function beginDateRefresh(coordinator: DateRefreshCoordinator, babySpaceId: string, dates: string[]): DateRefreshToken {
  const seq = coordinator.nextSeq + 1;
  const uniqueDates = Array.from(new Set(dates || []));
  coordinator.nextSeq = seq;
  if (coordinator.babySpaceId === babySpaceId) {
    for (const date of uniqueDates) coordinator.latestSeqByDate.set(date, seq);
  }
  return { generation: coordinator.generation, seq, babySpaceId, dates: uniqueDates };
}

function currentDateRefreshDates(coordinator: DateRefreshCoordinator, token: DateRefreshToken): string[] {
  if (token.generation !== coordinator.generation || token.babySpaceId !== coordinator.babySpaceId) return [];
  return token.dates.filter((date) => coordinator.latestSeqByDate.get(date) === token.seq);
}

module.exports = {
  createDateRefreshCoordinator,
  resetDateRefreshCoordinator,
  beginDateRefresh,
  currentDateRefreshDates
};
