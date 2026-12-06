type HomeRequestKind = "initial" | "retry" | "background";

type HomeRequestCoordinator = {
  nextSeq: number;
  activeSeq: number;
  babySpaceId: string;
  activeOwnsLoading: boolean;
};

type HomeRequestToken = {
  seq: number;
  babySpaceId: string;
  kind: HomeRequestKind;
  ownsLoading: boolean;
};

function createHomeRequestCoordinator(): HomeRequestCoordinator {
  return { nextSeq: 0, activeSeq: 0, babySpaceId: "", activeOwnsLoading: false };
}

function beginHomeRequest(
  coordinator: HomeRequestCoordinator,
  request: { babySpaceId: string; kind: HomeRequestKind; ownsLoading: boolean }
): HomeRequestToken {
  const inheritsLoading = coordinator.activeSeq > 0
    && coordinator.babySpaceId === request.babySpaceId
    && coordinator.activeOwnsLoading;
  const token = {
    seq: coordinator.nextSeq + 1,
    babySpaceId: request.babySpaceId,
    kind: request.kind,
    ownsLoading: request.ownsLoading || inheritsLoading
  };
  coordinator.nextSeq = token.seq;
  coordinator.activeSeq = token.seq;
  coordinator.babySpaceId = token.babySpaceId;
  coordinator.activeOwnsLoading = token.ownsLoading;
  return token;
}

function settleHomeRequest(coordinator: HomeRequestCoordinator, token: HomeRequestToken) {
  const current = token.seq === coordinator.activeSeq && token.babySpaceId === coordinator.babySpaceId;
  if (!current) return { current: false, ownsLoading: false };
  coordinator.activeSeq = 0;
  coordinator.activeOwnsLoading = false;
  return { current: true, ownsLoading: token.ownsLoading };
}

function invalidateHomeRequests(coordinator: HomeRequestCoordinator, babySpaceId = "") {
  coordinator.nextSeq += 1;
  coordinator.activeSeq = 0;
  coordinator.babySpaceId = babySpaceId;
  coordinator.activeOwnsLoading = false;
}

module.exports = {
  createHomeRequestCoordinator,
  beginHomeRequest,
  settleHomeRequest,
  invalidateHomeRequests
};
