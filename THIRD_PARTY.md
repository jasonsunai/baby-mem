# 第三方资料与依赖

奇宝记的原创源码采用 [MIT 许可证](LICENSE)。第三方参考资料通过本清单提供来源和链接。小程序运行所需的衍生数据位于 `src/miniprogram/`，其再分发条件按对应来源的条款核实。

## 儿童生长参考数据

WHO 和国家卫健委的数值表用于生成 `src/miniprogram/data/growthReferenceStandards.js`。开源分支通过以下链接提供原始表格。日常运行和 `npm test` 使用已生成的数据。

### WHO 儿童生长标准

| 指标 | 下载入口 |
| --- | --- |
| 年龄别体重 | [Weight-for-age](https://www.who.int/tools/child-growth-standards/standards/weight-for-age) |
| 年龄别身长和身高 | [Length/height-for-age](https://www.who.int/tools/child-growth-standards/standards/length-height-for-age) |
| 年龄别头围 | [Head circumference-for-age](https://www.who.int/tools/child-growth-standards/standards/head-circumference-for-age) |
| 年龄别 BMI | [Body mass index-for-age](https://www.who.int/toolkits/child-growth-standards/standards/body-mass-index-for-age-bmi-for-age) |

重建时，在各页 **Z-scores** 下下载男童和女童的 Excel 数值表，保存到 `docs/who2006/`。所需年龄段和本地文件名见生成脚本中的 `WHO_FILES`。WHO 对出版物和数据设有各自条款，表格及衍生数据适用的具体再分发条件待确认。 [WHO 版权与许可](https://www.who.int/about/policies/publishing/copyright) · [WHO 数据使用条款](https://www.who.int/about/policies/publishing/data-policy/terms-and-conditions)

### 国家卫生健康委

| 原始资料 | 项目用途 | 官方链接 |
| --- | --- | --- |
| 《婴幼儿营养喂养评估服务指南（试行）》 | 开发参考 | [印发通知和全部附件](https://www.nhc.gov.cn/fys/c100078/202502/19903ff647694f3a85ed6fe332380b34.shtml) |
| 3 岁以下婴幼儿年龄别体重标准差数值表 | 体重曲线 | [附件 2](https://www.nhc.gov.cn/fys/c100078/202502/19903ff647694f3a85ed6fe332380b34/files/1741749467471_33193.pdf) |
| 3 岁以下婴幼儿年龄别身长（身高）标准差数值表 | 身长和身高曲线 | [附件 3](https://www.nhc.gov.cn/fys/c100078/202502/19903ff647694f3a85ed6fe332380b34/files/1741749467402_32615.pdf) |
| 3 岁以下婴幼儿年龄别体质指数（BMI）标准差数值表 | BMI 曲线 | [附件 5](https://www.nhc.gov.cn/fys/c100078/202502/19903ff647694f3a85ed6fe332380b34/files/1741749467318_53665.pdf) |
| 3 岁以下婴幼儿营养喂养评估档案 | 开发参考 | [附件 1](https://www.nhc.gov.cn/fys/c100078/202502/19903ff647694f3a85ed6fe332380b34/files/1741749467592_46581.pdf) |
| 7 岁以下儿童生长标准（WS/T 423—2022） | 头围曲线，表 B.11 和 B.12 | [标准全文](https://www.nhc.gov.cn/wjw/c100179/202211/5522cdcd113a4c3a89e0acf318818460/files/1733125082501_81468.pdf) |

重建时，把表中用于曲线的四份 PDF 放入 `docs/nhc2025/`，按 [生成脚本](scripts/generate_growth_standards.py) 的 `NHC_2025_FILES` 和 `NHC_2022_HEAD_FILE` 命名。国家卫健委数值表衍生数据的再分发条件待确认。

准备好两组输入后，在仓库根目录执行：

```bash
python3 -m pip install -r scripts/requirements-growth.txt
python3 scripts/generate_growth_standards.py
```

### Fenton 2025 早产儿生长参考

`src/miniprogram/data/fenton2025GrowthReference.js` 是小程序运行所需的数据，源于 Fenton 2025 Bulk Processor 的输出，覆盖 PMA 24～50 周的五条百分位曲线。男童和女童 PDF 及 Mountex 数据仅用于生成过程中的探索。 [成长图说明](docs/preterm_infant_growth.md)

- [卡尔加里大学官方曲线页面与数据申请](https://ucalgary.ca/resource/preterm-growth-chart/preterm-growth-chart#obtain-data)（同页提供男童和女童原图）
- [Fenton 2025 论文](https://doi.org/10.1111/ppe.70035)
- [Fenton 官方计算工具](https://fentongrowth.ca/) · [Bulk Processor](https://fentongrowth.ca/BulkProcessingIndex) · [批处理手册](https://fentongrowth.ca/docs/Fenton2025BulkProcessorUsersManual.pdf) · [绘图手册](https://fentongrowth.ca/docs/Fenton2025PlotterUsersManual.pdf)
- [Mountex 图表数据仓库](https://github.com/Mountex/fenton_data) · [在线图表](https://mountex.github.io/fenton_data/)

从本地开发资料校验构建时，将已取得的项目输入 `qibaoji_fenton2025_v1.json` 放入 `docs/preterm_infant_growth_fenton2025/qibaoji_fenton2025_v1/`，然后运行 `python3 scripts/generate_fenton_growth_standards.py --check`。小程序运行和自动化测试直接使用生成模块。

官方区分研究或单个机构使用与商业使用。运行时衍生数据的再分发权限待单独确认。 [卡尔加里大学数据申请说明](https://ucalgary.ca/resource/preterm-growth-chart/preterm-growth-chart#obtain-data)

## 早产儿评估参考文献

以下资料用于设计讨论，发布快照保留原发布方链接。

- [不同胎龄新生儿出生时生长评价标准（WS/T 800—2022）](https://www.nhc.gov.cn/fzs/c100048/202208/c1a0aec21a0f43ef9f10d3d0847f62c9/files/1733124671172_44481.pdf)
- [国家卫生计生委关于印发早产儿保健工作规范的通知](https://www.nhc.gov.cn/fys/mrgzdt/201703/bd1c0e0d58644bf3b234150cdf5cb4ca.shtml)
- [《早产儿生后体格生长评价》，中华儿科杂志](https://doi.org/10.3760/cma.j.issn.0578-1310.2019.04.021)
- [美国儿科学会 Preterm Infant Growth Tools](https://www.aap.org/en/patient-care/newborn-infant-and-early-childhood-nutrition/newborn-and-infant-nutrition-assessment-tools/preterm-infant-growth-tools/)

## 疫苗计划

小程序使用 `src/miniprogram/utils/vaccinePlan.ts` 内置的计划模板。整理模板时使用的表格未记录原始文章链接，自费疫苗和替代方案的来源仍待补证。以下官方文件可用于核对国家免疫规划条目。发布前应核对模板与 2026 年版和当地接种安排。

- [国家免疫规划疫苗儿童免疫程序及说明（2021 年版）](https://www.nhc.gov.cn/cms-search/downFiles/7559f978e6be4ec585a9a1fe0d9224f6.pdf)
- [2025 年起百白破疫苗和白破疫苗免疫程序调整](https://app.www.gov.cn/govdata/gov/202412/27/523071/article.html)
- [国家免疫规划疫苗儿童免疫程序及说明（2026 年版）](https://www.ndcpa.gov.cn/jbkzzx/c100014/common/content/content_2073005020766703616.html)

## 软件依赖

| 项目 | 用途与许可 | 来源 |
| --- | --- | --- |
| Vant Weapp | 小程序组件，锁定 1.11.7，MIT | [源码和许可](https://github.com/youzan/vant-weapp/blob/dev/LICENSE) |
| wx-server-sdk | 微信云函数 SDK，MIT | [源码](https://github.com/wechat-miniprogram/wx-server-sdk) · [npm 包](https://www.npmjs.com/package/wx-server-sdk) |
| openpyxl | 生成脚本读取 Excel，MIT | [PyPI](https://pypi.org/project/openpyxl/) |
| pypdf | 生成脚本读取 PDF，BSD-3-Clause | [PyPI](https://pypi.org/project/pypdf/) · [5.x 许可证](https://github.com/py-pdf/pypdf/blob/5.9.0/LICENSE) |
| Caveman | 可选开发技能，曾在开发分支内置。各部分适用条款见上游说明 | [仓库和许可证](https://github.com/JuliusBrussee/caveman) |
| 微信小程序与云开发 | 平台接口和开发文档 | [小程序框架](https://developers.weixin.qq.com/miniprogram/dev/framework/) · [腾讯云 CloudBase](https://cloud.tencent.com/document/product/876) |
