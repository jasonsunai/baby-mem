const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), "utf8");
}

test("frontend cloud reads use a short single-flight cache with explicit invalidation", () => {
  const cacheTs = read("src/miniprogram/services/dataCache.ts");
  const summaryService = read("src/miniprogram/services/summaryService.ts");
  const recordService = read("src/miniprogram/services/recordService.ts");
  const babySpaceService = read("src/miniprogram/services/babySpaceService.ts");
  const memberService = read("src/miniprogram/services/memberService.ts");
  const cloudFileService = read("src/miniprogram/services/cloudFile.ts");

  assert.match(cacheTs, /function getCached/);
  assert.match(cacheTs, /inflight/);
  assert.match(cacheTs, /forceRefresh/);
  assert.match(cacheTs, /shouldCache/);
  assert.match(cacheTs, /cache\.load\.skip_store/);
  assert.match(cacheTs, /keyGenerations/);
  assert.match(cacheTs, /staleWhileRevalidateMs/);
  assert.match(cacheTs, /onRevalidated/);
  assert.match(cacheTs, /onRevalidateError/);
  assert.match(cacheTs, /cache\.stale_hit/);
  assert.match(cacheTs, /cache\.revalidate/);
  assert.match(cacheTs, /invalidateCacheByPrefix/);
  assert.match(cacheTs, /invalidateCacheByPrefix[\s\S]*advanceGeneration\(key\)/);

  assert.match(summaryService, /HOME_CACHE_TTL_MS/);
  assert.match(summaryService, /getCached<HomeSummary>/);
  assert.match(summaryService, /invalidateHomeCache/);

  assert.match(recordService, /RECORDS_CACHE_TTL_MS/);
  assert.match(recordService, /getCached<ListByDateResult>/);
  assert.match(recordService, /invalidateRecordsCache/);
  assert.match(recordService, /createRecord[\s\S]*invalidateRecordsCache/);
  assert.match(recordService, /updateRecord[\s\S]*invalidateRecordsCache/);
  assert.match(recordService, /deleteRecord[\s\S]*invalidateRecordsCache/);
  assert.match(recordService, /records:listHistory:\$\{babySpaceId\}:\$\{beforeDate\}:\$\{dayWindow\}/);
  assert.match(recordService, /callCloudFunction<ListHistoryResult>\("record", "listHistory"/);
  assert.match(recordService, /membersSnapshot/);
  assert.match(recordService, /invalidateCacheByPrefix\(`records:listHistory:\$\{babySpaceId\}:`\)/);

  const recordFn = read("src/cloudfunctions/record/handler.js");
  assert.match(recordFn, /action === "listHistory"/);
  assert.match(recordFn, /fetchAllQuery/);

  assert.match(babySpaceService, /BABY_SPACE_LIST_CACHE_TTL_MS/);
  assert.match(babySpaceService, /getCached<\{ babySpaces: BabySpaceListItem\[\] \}>/);
  assert.match(babySpaceService, /invalidateBabySpaceCache/);

  assert.match(memberService, /MEMBER_CACHE_TTL_MS/);
  assert.match(memberService, /getCached<\{ members: Member\[\] \}>/);
  assert.match(memberService, /invalidateMemberCache/);
  assert.match(memberService, /function resolveMemberAvatarUrls/);
  assert.match(memberService, /"member", "resolveAvatarUrls"/);

  assert.match(cloudFileService, /TEMP_FILE_URL_CACHE_TTL_MS/);
  assert.match(cloudFileService, /getCached<Record<string, string>>/);
  assert.match(cloudFileService, /cloudFile:tempUrl/);
  assert.match(cloudFileService, /invalidateTempFileUrlCache/);
});

test("cloud temp URL fallback never returns cloud file ids as image URLs", () => {
  const cloudFileService = read("src/miniprogram/services/cloudFile.ts");
  const familyTs = read("src/miniprogram/pages/mine/index.ts");
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const familyWxml = read("src/miniprogram/pages/mine/index.wxml");
  const recordsWxml = read("src/miniprogram/pages/records/index.wxml");
  const babyListWxml = read("src/miniprogram/pages/babyList/index.wxml");
  const onboardingWxml = read("src/miniprogram/pages/onboarding/index.wxml");

  assert.match(cloudFileService, /TEMP_FILE_URL_CACHE_VERSION/);
  assert.match(cloudFileService, /cloudFile:tempUrl:\$\{TEMP_FILE_URL_CACHE_VERSION\}/);
  assert.doesNotMatch(cloudFileService, /result\[fileId\] = fileId/);
  assert.doesNotMatch(cloudFileService, /item\.tempFileURL \|\| item\.fileID/);
  assert.match(cloudFileService, /return Promise\.resolve\(\{\}\)/);
  assert.match(cloudFileService, /resolve\(\{\}\)/);
  assert.match(cloudFileService, /shouldCache/);
  assert.match(cloudFileService, /ids\.every\(\(id\) => Boolean\(urls\[id\]\)\)/);
  assert.match(familyTs, /!isCloudFileId\(resolved\)/);
  assert.doesNotMatch(familyTs, /resolveFamilyAvatarUrls/);
  assert.doesNotMatch(familyTs, /resolveMemberAvatarUrls\(babySpaceId, missingFileIds\)/);
  assert.doesNotMatch(recordsTs, /resolveTempFileUrls\(collectPoopPhotoFileIds/);
  assert.doesNotMatch(recordsWxml, /src="\{\{home\.baby\.avatarFileId\}\}"/);
  assert.doesNotMatch(familyWxml, /src="\{\{currentBaby\.avatarFileId\}\}"/);
  assert.doesNotMatch(babyListWxml, /src="\{\{item\.avatarFileId\}\}"/);
  assert.doesNotMatch(onboardingWxml, /avatarTempPath \|\| avatarFileId/);
  assert.match(babyListWxml, /item\.avatarUrl/);
  assert.match(onboardingWxml, /avatarText/);
  assert.match(recordsWxml, /加载照片失败/);
});

test("tab pages cache stable reads and member subpage owns overview refresh", () => {
  const quickRecordTs = read("src/miniprogram/components/quick-record-sheet/index.ts");
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const familyTs = read("src/miniprogram/pages/mine/index.ts");
  const memberTs = read("src/miniprogram/pages/member/index.ts");

  assert.match(quickRecordTs, /const TIMER_RENDER_INTERVAL_MS = 1000/);
  assert.match(quickRecordTs, /timerRuntime/);
  assert.match(quickRecordTs, /renderBreastTimer\(force\)[\s\S]*this\.data\.visible/);

  assert.match(recordsTs, /this\.loadInitial\(\)/);
  assert.match(recordsTs, /loadInitial\(options:/);
  assert.match(recordsTs, /listRecordsByDate\([\s\S]*forceRefresh/);
  assert.match(recordsTs, /this\.loadInitial\(\{ forceRefresh: true \}\)/);
  assert.match(recordsTs, /recordsRuntime/);
  assert.match(recordsTs, /recordsRuntime\.recordsByKey/);
  assert.match(recordsTs, /recordsRuntime\.dayGroups/);
  assert.doesNotMatch(recordsTs, /this\.data\.records as CareRecord\[\]/);
  assert.doesNotMatch(recordsTs, /this\.data\.displayRecords as ReturnType/);

  assert.match(familyTs, /this\.reload\(\{ preferCache: true \}\)/);
  assert.doesNotMatch(familyTs, /this\.reload\(\{ preferCache: true, forceRefreshMembers: true \}\)/);
  assert.doesNotMatch(familyTs, /this\.reload\(\{ preferCache: true, forceRefresh: true \}\)/);
  assert.match(familyTs, /reload\(options\?:/);
  assert.match(familyTs, /const forceRefresh = Boolean\(options\?\.forceRefresh\)/);
  assert.match(familyTs, /listBabySpaces\(\{[\s\S]*forceRefresh,[\s\S]*staleWhileRevalidateMs/);
  assert.doesNotMatch(familyTs, /getFamilyOverview/);
  assert.match(memberTs, /getFamilyOverview\(babySpaceId, \{[\s\S]*forceRefresh:[\s\S]*staleWhileRevalidateMs/);
  assert.match(familyTs, /babySpaces\?: BabySpaceSource\[\]/);
  assert.match(familyTs, /function mapBabySpaces/);
  assert.match(familyTs, /mineReloadSeq/);
  assert.doesNotMatch(familyTs, /listMembers\(currentBabySpaceId/);
  assert.doesNotMatch(familyTs, /listJoinRequests\(currentBabySpaceId/);

  assert.match(familyTs, /currentBaby: seedCurrent/);
  assert.match(memberTs, /resolveAccessibleBabySpace\(app/);
});

test("records page keeps summary load failures separate from create-baby empty state", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const recordsWxml = read("src/miniprogram/pages/records/index.wxml");

  assert.match(recordsTs, /homeLoadFailed: false/);
  assert.match(recordsTs, /retryHome\(\)/);
  assert.match(recordsTs, /homeLoadFailed: true/);
  assert.match(recordsTs, /handleAccessDenied\(getApp\(\), error\)/);
  assert.match(recordsTs, /home:\s*null/);

  const loadFailedIndex = recordsWxml.indexOf("homeLoadFailed");
  const createBabyIndex = recordsWxml.indexOf("暂无可访问的宝宝空间");
  assert.ok(loadFailedIndex !== -1, "today page should render a dedicated load-failed state");
  assert.ok(createBabyIndex !== -1, "today page should keep the real no-access empty state");
  assert.notEqual(loadFailedIndex, createBabyIndex);
});

test("current baby space exposes a network-free candidate and confirms access when required", () => {
  const currentBabySpaceTs = read("src/miniprogram/services/currentBabySpace.ts");
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const sessionBootstrapTs = read("src/miniprogram/services/sessionBootstrap.ts");

  assert.match(currentBabySpaceTs, /forceRefresh\?: boolean/);
  assert.match(currentBabySpaceTs, /function readBabySpaceCandidate\(app: AppInstance\)/);
  assert.match(currentBabySpaceTs, /source: "global"/);
  assert.match(currentBabySpaceTs, /source: "preferred"/);
  assert.doesNotMatch(currentBabySpaceTs.match(/function readBabySpaceCandidate[\s\S]*?\n}/)?.[0] || "", /listBabySpaces/);
  assert.match(currentBabySpaceTs, /const shouldForceRefresh = Boolean\(options\.forceRefresh \|\| \(!preferredBabySpaceId && !globalBabySpaceId && !sessionDefaultBabySpaceId\)\)/);
  assert.match(currentBabySpaceTs, /listBabySpaces\(\{ forceRefresh: shouldForceRefresh \}\)/);
  assert.doesNotMatch(currentBabySpaceTs, /listBabySpaces\(\{ forceRefresh: true \}\)/);

  assert.match(sessionBootstrapTs, /resolveAccessibleBabySpace\(app, \{ sessionDefaultBabySpaceId: session\.defaultBabySpaceId \}\)/);
  assert.match(recordsTs, /resolveBabySpace\(forceRefresh = false\)/);
  assert.match(recordsTs, /const candidate = readBabySpaceCandidate\(app\)/);
  assert.match(recordsTs, /if \(candidate\.babySpaceId && !forceRefresh\)[\s\S]*return \{ babySpaceId: candidate\.babySpaceId/);
  assert.match(recordsTs, /if \(!app\.globalData\.authReadyDone && app\.globalData\.authReady\) await app\.globalData\.authReady;[\s\S]*resolveAccessibleBabySpace\(app, \{ forceRefresh \}\)/);
  assert.match(recordsTs, /accessFallbackAttempted/);
  assert.match(recordsTs, /resolveAccessibleBabySpace\(app, \{ forceRefresh: true \}\)/);
});

test("quick save shows success before records background refresh settles", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const quickRecordTs = read("src/miniprogram/components/quick-record-sheet/index.ts");

  assert.match(quickRecordTs, /Toast\.success\(message\);[\s\S]*this\.triggerEvent\("saved", \{ record \}\)/);
  assert.match(quickRecordTs, /this\.completeSave\(result\.record, "已开始睡眠"\)/);
  assert.match(recordsTs, /onQuickRecordSaved[\s\S]*refreshAffectedDates\(null, event\.detail\?\.record \|\| null\)/);
  assert.match(recordsTs, /refreshAffectedDates[\s\S]*listRecordsByDate[\s\S]*getHome/);
});

test("member subpage uses a single overview call instead of separate member and join request reads", () => {
  const memberService = read("src/miniprogram/services/memberService.ts");
  const familyTs = read("src/miniprogram/pages/member/index.ts");
  const memberFn = read("src/cloudfunctions/member/handler.js");

  assert.match(memberService, /function getFamilyOverview/);
  assert.match(memberService, /getCached<FamilyOverview>/);
  assert.match(memberService, /callCloudFunction<FamilyOverview>\("member", "overview"/);
  assert.match(memberService, /member:\$\{babySpaceId\}:overview/);

  assert.match(familyTs, /getFamilyOverview\(babySpaceId, \{[\s\S]*forceRefresh:[\s\S]*staleWhileRevalidateMs/);
  assert.doesNotMatch(familyTs, /listMembers\(currentBabySpaceId/);
  assert.doesNotMatch(familyTs, /listJoinRequests\(currentBabySpaceId/);

  assert.match(memberFn, /if \(action === "overview"\)/);
  assert.match(memberFn, /enrichAndApplyAvatars/);
  assert.match(memberFn, /const activeMembers = \(membersResult\.data \|\| \[\]\)\.filter/);
  assert.match(memberFn, /const pendingMembers = \(pendingResult\.data \|\| \[\]\)\.filter/);
  assert.match(memberFn, /member.overview.ok/);
});

test("records page default first screen covers yesterday through today and logs access cost", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");

  assert.match(recordsTs, /function yesterday\(\)[\s\S]*addBusinessDays\(today\(\), -1\)/);
  assert.match(recordsTs, /requiredDates: \[todayText, yesterdayText\]/);
  assert.match(recordsTs, /const startedAt = Date\.now\(\)/);
  assert.match(recordsTs, /accessDurationMs: Date\.now\(\) - startedAt/);
  assert.match(recordsTs, /records\.initial\.start[\s\S]*accessDurationMs/);
  assert.match(recordsTs, /records\.initial\.ok[\s\S]*accessDurationMs,[\s\S]*durationMs: Date\.now\(\) - startedAt/);
});

test("cloud functions avoid unbounded historical sleep and member/baby batch N+1 queries", () => {
  const summaryFn = read("src/cloudfunctions/summary/handler.js");
  const recordFn = read("src/cloudfunctions/record/handler.js");
  const memberFn = read("src/cloudfunctions/member/handler.js");
  const babySpaceFn = read("src/cloudfunctions/babySpace/handler.js");
  const indexes = read("src/database/indexes.json");

  assert.match(summaryFn, /fetchOlderSleepCandidateRecords/);
  assert.match(summaryFn, /const OLDER_SLEEP_LOOKBACK_MS = 48 \* 60 \* 60 \* 1000/);
  assert.match(summaryFn, /const lookbackStartIso = sleepLookbackStartIso\(startIso\)/);
  assert.match(summaryFn, /startTime: _\.gte\(lookbackStartIso\)\.and\(_\.lt\(startIso\)\)/);
  assert.match(summaryFn, /endTime: null/);
  assert.doesNotMatch(summaryFn, /type: "sleep",\n\s+deletedAt: null,\n\s+startTime: _\.lt\(startIso\)\n\s+\}\)\n\s+\.get\(\)/);

  assert.match(recordFn, /fetchOlderSleepCandidateRecords/);
  assert.match(recordFn, /const OLDER_SLEEP_LOOKBACK_MS = 48 \* 60 \* 60 \* 1000/);
  assert.match(recordFn, /const lookbackStartIso = sleepLookbackStartIso\(startIso\)/);
  assert.match(recordFn, /startTime: _\.gte\(lookbackStartIso\)\.and\(_\.lt\(startIso\)\)/);
  assert.match(recordFn, /endTime: null/);
  assert.doesNotMatch(recordFn, /type: "sleep",\n\s+deletedAt: null,\n\s+startTime: _\.lt\(startIso\)\n\s+\}\)\n\s+\.get\(\)/);

  assert.match(memberFn, /db\.command/);
  assert.match(memberFn, /_id: _\.in\(uniqueIds\)/);
  assert.match(babySpaceFn, /db\.command/);
  assert.match(babySpaceFn, /_id: _\.in\(babySpaceIds\)/);

  assert.match(indexes, /babySpaceId_type_deletedAt_startTime/);
  assert.match(indexes, /babySpaceId_type_deletedAt_endTime/);
  assert.match(indexes, /babySpaceId_deletedAt_startTime/);
});

test("summary.getHome keeps independent database reads off the critical path", () => {
  const summaryFn = read("src/cloudfunctions/summary/handler.js");

  assert.match(summaryFn, /const \[\s*startedToday,\s*olderSleeps\s*\] = await Promise\.all/);
  assert.match(summaryFn, /const RECENT_RECORD_LIMIT = 50/);
  assert.match(summaryFn, /fetchRecentStateRecords/);
  assert.doesNotMatch(summaryFn, /fetchLatestRecords/);
  assert.match(summaryFn, /activeMemberResult/);
  assert.match(summaryFn, /const \[\s*babyResult,\s*memberResult,\s*homeRecords\s*\] = await Promise\.all/);
  assert.doesNotMatch(summaryFn, /findActiveMember/);
});

test("member list keeps independent database reads off the critical path", () => {
  const memberFn = read("src/cloudfunctions/member/handler.js");

  assert.match(memberFn, /const \[\s*activeMember,\s*members\s*\] = await Promise\.all/);
  assert.match(memberFn, /const \[\s*result,\s*babyResult\s*\] = await Promise\.all/);
  assert.match(memberFn, /member\.resolveAvatarUrls\.ok/);
  assert.match(memberFn, /getTempFileUrls\(fileIds\)/);
});

test("record list keeps independent database reads off the critical path", () => {
  const recordFn = read("src/cloudfunctions/record/handler.js");

  assert.match(recordFn, /const \[\s*startedInRange,\s*olderSleeps\s*\] = await Promise\.all/);
  assert.match(recordFn, /const \[\s*memberResult,\s*allRecords\s*\] = await Promise\.all/);
});

test("summary.getHome and record cloud functions emit segmented timing logs for slow-point diagnosis", () => {
  const summaryFn = read("src/cloudfunctions/summary/handler.js");
  const recordFn = read("src/cloudfunctions/record/handler.js");

  // summary.getHome segmented timing
  assert.match(summaryFn, /const userResolveStartedAt = Date\.now\(\)/);
  assert.match(summaryFn, /const userResolveMs = Date\.now\(\) - userResolveStartedAt/);
  assert.match(summaryFn, /const memberCheckStartedAt = Date\.now\(\)/);
  assert.match(summaryFn, /const memberCheckMs = Date\.now\(\) - memberCheckStartedAt/);
  assert.match(summaryFn, /const dbQueryStartedAt = Date\.now\(\)/);
  assert.match(summaryFn, /const dbQueryMs = Date\.now\(\) - dbQueryStartedAt/);
  assert.match(summaryFn, /const formatStartedAt = Date\.now\(\)/);
  assert.match(summaryFn, /const formatMs = Date\.now\(\) - formatStartedAt/);
  assert.match(summaryFn, /const tempUrlStartedAt = Date\.now\(\)/);
  assert.match(summaryFn, /const tempUrlMs = Date\.now\(\) - tempUrlStartedAt/);
  assert.match(summaryFn, /userResolveMs,[\s\S]*memberCheckMs,[\s\S]*dbQueryMs,[\s\S]*formatMs,[\s\S]*tempUrlMs,[\s\S]*durationMs/);

  // record.listByDate segmented timing
  assert.match(recordFn, /const memberCheckStartedAt = Date\.now\(\);[\s\S]*assertActiveMember[\s\S]*const memberCheckMs/);
  assert.match(recordFn, /const dbQueryStartedAt = Date\.now\(\);[\s\S]*fetchRangeCandidateRecords[\s\S]*const dbQueryMs/);
  assert.match(recordFn, /const formatStartedAt = Date\.now\(\)/);
  assert.match(recordFn, /const formatMs = Date\.now\(\) - formatStartedAt/);
  assert.match(recordFn, /const tempUrlStartedAt = Date\.now\(\)/);
  assert.match(recordFn, /const tempUrlMs = Date\.now\(\) - tempUrlStartedAt/);
  assert.match(recordFn, /_timing: \{ memberCheckMs, dbQueryMs, formatMs, tempUrlMs \}/);
  assert.match(recordFn, /timing: result\._timing/);

  // record.endSleep segmented timing
  assert.match(recordFn, /const memberCheckStartedAt = Date\.now\(\);[\s\S]*assertActiveMember[\s\S]*const memberCheckMs/);
  assert.match(recordFn, /const dbQueryStartedAt = Date\.now\(\);[\s\S]*const dbQueryMs = Date\.now\(\) - dbQueryStartedAt/);
  assert.match(recordFn, /const updateStartedAt = Date\.now\(\)/);
  assert.match(recordFn, /const updateMs = Date\.now\(\) - updateStartedAt/);
  assert.match(recordFn, /_timing: \{ memberCheckMs, dbQueryMs, updateMs \}/);
  assert.match(recordFn, /timing: record\._timing/);

  // _timing is stripped from response payloads
  assert.match(recordFn, /const \{ _timing: endSleepTiming, \.\.\.endSleepRecord \} = record/);
  assert.match(recordFn, /const \{ _timing: listByDateTiming, \.\.\.listByDateResult \} = result/);
});

test("cold-path cloud functions emit a first-invocation flag and unified timing fields", () => {
  const authFn = read("src/cloudfunctions/auth/handler.js");
  const babySpaceFn = read("src/cloudfunctions/babySpace/handler.js");
  const memberFn = read("src/cloudfunctions/member/handler.js");
  const summaryFn = read("src/cloudfunctions/summary/handler.js");
  const recordFn = read("src/cloudfunctions/record/handler.js");
  const unifiedFields = /coldStart,[\s\S]*userResolveMs,[\s\S]*memberCheckMs,[\s\S]*dbQueryMs,[\s\S]*formatMs,[\s\S]*tempUrlMs,[\s\S]*durationMs/;

  assert.match(authFn, /let coldStartPending = true/);
  assert.match(authFn, /auth\.bootstrap\.ok[\s\S]*coldStart,[\s\S]*userResolveMs,[\s\S]*memberCheckMs,[\s\S]*dbQueryMs,[\s\S]*formatMs,[\s\S]*tempUrlMs,[\s\S]*durationMs/);
  assert.match(babySpaceFn, /let coldStartPending = true/);
  assert.match(babySpaceFn, /babySpace\.list\.ok[\s\S]*coldStart,[\s\S]*userResolveMs,[\s\S]*memberCheckMs,[\s\S]*dbQueryMs,[\s\S]*formatMs,[\s\S]*tempUrlMs,[\s\S]*durationMs/);
  assert.match(memberFn, /let coldStartPending = true/);
  assert.match(memberFn, /member\.overview\.ok[\s\S]*coldStart,[\s\S]*userResolveMs,[\s\S]*memberCheckMs,[\s\S]*dbQueryMs,[\s\S]*formatMs,[\s\S]*tempUrlMs,[\s\S]*durationMs/);
  assert.match(summaryFn, /let coldStartPending = true/);
  assert.match(summaryFn, unifiedFields);
  assert.match(recordFn, /let coldStartPending = true/);
  assert.match(recordFn, unifiedFields);
});

test("records and mine success logs expose critical-path wait phases", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const mineTs = read("src/miniprogram/pages/mine/index.ts");

  assert.match(recordsTs, /records\.initial\.ok[\s\S]*authWaitMs,[\s\S]*dataWaitMs,[\s\S]*renderApplyMs/);
  assert.match(mineTs, /mine\.reload\.ok[\s\S]*authWaitMs,[\s\S]*spaceWaitMs,[\s\S]*usedSessionSpaces/);
});

test("invite link launch skips the serial auth bootstrap before resolving invite", () => {
  const appTs = read("src/miniprogram/app.ts");
  const inviteTs = read("src/miniprogram/pages/invite/index.ts");
  const sessionBootstrapTs = read("src/miniprogram/services/sessionBootstrap.ts");

  assert.match(appTs, /isInviteLaunch/);
  assert.match(appTs, /completeAuthWithoutBootstrap\(this\)/);
  assert.match(sessionBootstrapTs, /function startAuthBootstrap/);
  assert.match(sessionBootstrapTs, /function completeAuthWithoutBootstrap/);
  assert.match(sessionBootstrapTs, /function isInviteLaunch/);
  assert.match(sessionBootstrapTs, /\.split\("\?"\)\[0\]/);

  const waitIndex = inviteTs.indexOf("this.waitForAuthReady()");
  const resolveIndex = inviteTs.indexOf("resolveInvite(token)");
  const refreshIndex = inviteTs.indexOf("this.refreshAuthSessionInBackground()", resolveIndex);
  assert.ok(resolveIndex !== -1, "invite page should resolve the invite");
  assert.ok(refreshIndex !== -1, "invite page should refresh auth in the background after resolve");
  assert.ok(waitIndex === -1 || waitIndex > resolveIndex, "invite resolve should not wait for auth bootstrap first");
  assert.ok(refreshIndex > resolveIndex, "auth refresh should start after the invite is resolved");
});
test("babySpace and member caches use extended TTL for infrequently changing data", () => {
  const babySpaceService = read("src/miniprogram/services/babySpaceService.ts");
  const memberService = read("src/miniprogram/services/memberService.ts");

  assert.match(babySpaceService, /const BABY_SPACE_LIST_CACHE_TTL_MS = 60000/);
  assert.match(memberService, /const MEMBER_CACHE_TTL_MS = 60000/);
});
test("summary.getHome queries each current-state category with bounded parallel reads", () => {
  const summaryFn = read("src/cloudfunctions/summary/handler.js");

  assert.match(summaryFn, /fetchLatestStateRecords/);
  assert.match(summaryFn, /Promise\.allSettled\(missing\.map/);
  assert.match(summaryFn, /hasStateRecord/);
  assert.match(summaryFn, /\.orderBy\("startTime", "desc"\)[\s\S]*?\.limit\(1\)/);
  assert.doesNotMatch(summaryFn, /fetchLatestGrowthStateRecords/);
});

test("summary.getHome restores fetchRecentStateRecords for cross-day recent records", () => {
  const summaryFn = read("src/cloudfunctions/summary/handler.js");

  assert.match(summaryFn, /const \[summaryRecords,\s*recentStateRecords\] = await Promise\.all/);
  assert.match(summaryFn, /fetchRecentStateRecords/);
  assert.match(summaryFn, /const recentRecords = sortDesc\(recentStateRecords[\s\S]*\)\.slice\(0, 5\)/);
  assert.match(summaryFn, /stateRecords:\s*uniqueRecords\(\[\.\.\.summaryRecords,\s*\.\.\.recentStateRecords,\s*\.\.\.latestState\.records\]\)/);
});
test("auth.bootstrap returns babySpaces to eliminate cold start babySpace.list call", () => {
  const authFn = read("src/cloudfunctions/auth/handler.js");
  const authService = read("src/miniprogram/services/authService.ts");
  const sessionBootstrap = read("src/miniprogram/services/sessionBootstrap.ts");
  const babySpaceService = read("src/miniprogram/services/babySpaceService.ts");

  assert.match(authFn, /babySpaces: babySpaces/);
  assert.match(authFn, /async function listBabySpacesForUser\(currentUser, timing\)/);
  assert.match(authFn, /action === "bootstrap"[\s\S]*listBabySpacesForUser/);

  assert.match(authService, /babySpaces\?:/);
  assert.match(sessionBootstrap, /preloadBabySpaces/);
  assert.match(babySpaceService, /function preloadBabySpaces/);
  assert.match(babySpaceService, /entries\["babySpace:list"\]/);
  assert.match(babySpaceService, /entry\.expiresAt = Date\.now\(\) \+ BABY_SPACE_LIST_CACHE_TTL_MS/);
});
test("record.listByDate accepts membersSnapshot to skip members DB query", () => {
  const recordFn = read("src/cloudfunctions/record/handler.js");
  const recordService = read("src/miniprogram/services/recordService.ts");
  const dataCache = read("src/miniprogram/services/dataCache.ts");

  assert.match(recordFn, /input\.membersSnapshot/);
  assert.match(recordFn, /input\.membersSnapshot \? Promise\.resolve\(\{ data: null \}\) : db\.collection\("members"\)/);
  assert.match(recordFn, /const members = input\.membersSnapshot \|\| memberResult\.data \|\| \[\]/);

  assert.match(recordService, /membersSnapshot/);
  assert.match(recordService, /getCachedEntry/);
  assert.match(dataCache, /getCachedEntry/);
});

test("miniprogram enables required-component lazy code loading", () => {
  const appConfig = JSON.parse(read("src/miniprogram/app.json"));
  assert.equal(appConfig.lazyCodeLoading, "requiredComponents");
});
