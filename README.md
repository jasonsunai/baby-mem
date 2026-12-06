# 奇宝记 · baby-mem

奇宝记是一款微信小程序，帮助父母和其他照护者一起记录宝宝的日常照护和成长，交接时可以直接查看宝宝当前状态、今日汇总和最近记录。

## 功能

- **照护记录**：支持亲喂计时、瓶喂、尿片、睡眠计时、补剂和简记。尿片记录可附大便照片，简记可附照片。历史记录支持按日期查看、补录、编辑和删除。
- **成长与趋势**：记录体重、身长和头围，按同日测量值计算 BMI。成长图可查看 WHO 和国家卫健委参考曲线，早产儿支持出生胎龄、矫正年龄和 Fenton 2025 曲线。喂养图分为全部、睡眠、喂奶和尿片四类。
- **家庭协作**：可创建和切换多个宝宝空间，通过微信分享邀请照护者申请加入。成员获批后可查看该空间的记录，记录保留记录人。
- **疫苗计划**：可查看参考接种计划、添加自费疫苗并标记接种状态。计划修改和接种状态保存在当前设备。

成长曲线和疫苗计划用于记录和参考，医疗判断与接种安排请以专业人员和当地接种机构的意见为准。

## 扫码体验

微信扫码体验奇宝记。需要自行部署，请参阅下方的「本地开发与自建部署」。

<img src=".github/assets/qibaoji-miniprogram-code.jpg" alt="奇宝记微信小程序码" width="220">

## 技术栈

前端采用原生微信小程序、TypeScript 和 Vant Weapp。后端使用微信云开发，业务数据经云函数读写，云函数根据微信身份和宝宝空间成员权限授权。图片存储在云存储。

| 路径 | 用途 |
| --- | --- |
| `src/miniprogram/` | 小程序页面、组件、业务逻辑和运行时参考数据 |
| `src/cloudfunctions/` | `auth`、`babySpace`、`invite`、`member`、`record`、`summary` |
| `src/database/` | 业务集合初始化说明和索引定义 |
| `scripts/`、`test/` | 数据生成、部署版本核验和自动化测试 |

## 本地开发与自建部署

首次运行需要 Node.js、npm、微信开发者工具，以及有权限使用的 **真实微信小程序 AppID** 和 **云开发环境 ID**。开源配置里的 `touristappid` 是占位值，云环境 ID 默认留空。加载用户资料和新建宝宝空间都依赖云函数，导入源码后需完成以下配置。

### 1. 填写 AppID 并导入项目

在微信公众平台的小程序后台获取 AppID，用有该小程序开发权限的微信账号登录开发者工具。在仓库根目录新建 `project.private.config.json`，或在已有文件中加入 `appid` 字段，保留其他本地设置。

```json
{
  "appid": "你的微信小程序 AppID"
}
```

用微信开发者工具导入包含 `project.config.json` 的仓库根目录。在「详情 → 基本信息」确认 AppID 已生效。如果仍显示 `touristappid`，在该页切换 AppID 后重新打开项目。`project.private.config.json` 已被 Git 忽略，公共配置保留 `touristappid`。 [微信开发者工具项目配置说明](https://developers.weixin.qq.com/miniprogram/dev/devtools/projectconfig.html)

### 2. 配置云环境 ID

在开发者工具打开「云开发」，开通或选择该 AppID 有权使用的环境。从云开发控制台复制环境 ID，在本地编辑 [`src/miniprogram/config/env.ts`](src/miniprogram/config/env.ts) 中的 `CLOUD_ENV_IDS`。

```ts
const CLOUD_ENV_IDS: Record<AppEnv, string> = {
  dev: "你的开发环境 ID",
  prod: ""
};
```

开发版和体验版读取 `dev`，首次本地运行填这一项即可。正式版读取 `prod`，发布前填写独立的正式环境 ID，并在该环境重复数据库初始化和云函数部署。提交开源代码时保留两个空值。

### 3. 初始化数据库和云存储

在目标云环境创建 `users`、`babySpaces`、`members`、`records`、`invites`、`auditLogs` 六个集合，设置为仅服务端访问，并按索引定义建索引。 [数据库初始化说明](src/database/README.md) · [索引定义](src/database/indexes.json)

云存储可从「仅创建者及管理员可读写」的私有权限开始配置。确认小程序用户能上传头像和记录照片，并验证已获批的家庭成员能在小程序内预览共享图片。 [云存储权限说明](https://docs.cloudbase.net/storage/data-permission)

### 4. 部署云函数

在开发者工具中右键 `src/cloudfunctions/`，将「当前环境」设为第 2 步填写的环境。分别右键 `auth`、`babySpace`、`invite`、`member`、`record`、`summary`，选择「上传并部署（云端安装依赖）」。在云开发控制台确认六个函数都已部署到该环境。 [腾讯云云函数部署说明](https://cloud.tencent.com/document/product/583/30936)

### 5. 安装依赖、编译并验证

在仓库根目录运行 `npm ci`。在微信开发者工具中选择「工具 -> 构建 npm」，然后点击「编译」。项目已配置内置 TypeScript 编译插件，Vant Weapp 的构建产物位于 `src/miniprogram/miniprogram_npm/`。

先打开「我的」，确认用户资料能加载，再用测试资料新建宝宝空间。继续新增一条带照片的简记并重新打开预览，用另一个微信账号验证邀请、审批和成员访问。

### 常见启动问题

| 现象或错误 | 检查项 |
| --- | --- |
| `CLOUD_ENV_MISSING`，或「用户资料加载失败」和「创建失败」同时出现 | 检查 AppID 是否生效、当前版本对应的 `dev` 或 `prod` 是否已填写，然后重新编译。 |
| `FUNCTION_NOT_FOUND` 或 `-501000` | 确认报错的函数已部署，且部署环境与小程序配置的环境 ID 一致。 |
| 云函数日志提示集合不存在 | 在同一云环境创建日志指向的集合，核对集合名大小写。 |
| 编译找不到 `@vant/weapp` 组件 | 在仓库根目录执行 `npm ci`，再通过开发者工具执行「构建 npm」。 |

排查时查看开发者工具 Console 的完整错误，用户资料对应 `auth.bootstrap`，新建宝宝空间对应 `babySpace.create`。

## 测试与部署核验

本地测试会直接加载 TypeScript 文件，建议使用 Node.js 24 或更新版本。 [Node.js TypeScript 支持](https://nodejs.org/docs/latest-v24.x/api/typescript.html)

```bash
npm test
```

云函数部署后，可用已登录且有目标环境权限的微信开发者工具 CLI 核对云端源码：

```bash
node scripts/verify_cloud_function_sources.js --env '<你的云环境 ID>'
```

追加 `--functions record` 可只核对 `record`。脚本只读下载并比较运行时 JS、依赖和运行时元数据，以及存在的锁文件。云端实际安装的 SDK 版本需单独核对。

## 参考资料与许可

- [产品需求](docs/PRD.md)、[维护与发布计划](docs/PLAN.md) 和 [技术架构](docs/ARCHITECTURE.md) 描述当前实现。早产儿曲线口径见 [早产儿成长图说明](docs/preterm_infant_growth.md)。
- 奇宝记原创源码采用 [MIT 许可证](LICENSE)。第三方软件、资料及其衍生数据分别适用各自的权利条款。
- 生长数据、疫苗计划和软件依赖的来源、下载链接及授权状态见 [第三方资料与依赖](THIRD_PARTY.md)。
- 自建实例面向实际用户提供服务前，应按运营情况更新 [用户协议](docs/USER_AGREEMENT.md)、[隐私政策](docs/PRIVACY_POLICY.md) 及小程序内展示的版本。
