# 奇宝记技术架构

## 应用结构

- `src/miniprogram/` 为原生微信小程序，页面和组件使用 TypeScript、WXML、WXSS；通用组件使用 Vant Weapp。记录页是启动页，主导航为图表、记录和我的。
- `src/miniprogram/services/` 封装云函数调用、会话、宝宝空间选择和缓存。云端业务读写由云函数执行。
- `src/miniprogram/shared/domain/` 负责成长参考、年龄口径和图表数据处理。疫苗计划按宝宝空间存放在设备本地缓存。
- `src/cloudfunctions/` 为云函数。各函数独立部署，使用微信云上下文识别调用者。部署与环境配置见 [README](../README.md)。

## 云函数

客户端按 `{ action, input }` 调用云函数，业务响应采用 `{ ok, data, error }`。每个云函数提供 `ping`。

| 函数 | 主要动作 |
| --- | --- |
| `auth` | `bootstrap` 获取用户和宝宝空间，`updateProfile` 更新资料 |
| `babySpace` | `list`、`create`、`update`、`delete` 管理宝宝空间 |
| `invite` | `create`、`resolve`、`accept`、`revoke` 管理家庭邀请和加入申请 |
| `member` | `list`、`overview`、`listJoinRequests`、`resolveAvatarUrls`、`approveJoinRequest`、`rejectJoinRequest`、`updateRole`、`updateRelation`、`remove` |
| `record` | `create`、`endSleep`、`listByDate`、`listHistory`、`listGrowth`、`update`、`delete` |
| `summary` | `getHome` 返回宝宝状态、当日汇总及最近事件 |

## 数据与权限

- `users` 将微信 OpenID 映射到内部用户 ID。一个 `babySpaces` 文档对应一个宝宝和照护空间。用户与空间的关系、角色和状态记录在 `members`。
- `records` 保存喂养、尿片、睡眠、成长指标、补剂和简记。照护记录携带宝宝空间、创建者、记录时间和软删除状态。出生胎龄以整数天保存。
- `invites` 保存邀请令牌摘要、有效期和使用状态。打开邀请只能申请加入。云函数根据有效成员身份、角色和记录归属执行访问校验。
- `auditLogs` 保存关键业务操作和创建、加入时的协议同意版本。用户政策说明见 [用户协议](USER_AGREEMENT.md) 和 [隐私政策](PRIVACY_POLICY.md)。
- 头像和记录照片放在云存储。大便和简记记录保存文件 ID，记录列表在权限校验后返回展示用的临时 URL。记录软删除使用 `deletedAt`，对象清理和保留期限需结合部署策略核验。
- 集合和索引见 [数据库初始化说明](../src/database/README.md) 和 [索引定义](../src/database/indexes.json)。

## 验证

`npm test` 覆盖云函数业务、成员权限、记录状态、成长算法及页面回归。云端规则和真机交互按 [发布计划](PLAN.md) 验收。
