# LittleSteps 系统架构

- 版本：v1.2（2026-11-28 复核更新）
- 状态基线：本文件所有"已实现/未实现"判断以 **2026-11-28 14:54 工作树复核** 为准。该工作树由多个任务并行修改，后续仍可能变化；每次实质变化应在文末追加修订记录。
- 技术选型理由：见 `docs/ADR-0001.md`；数据契约：见 `docs/DATA.md`；隐私边界：见 `docs/PRIVACY.md`

## 1. 目标与非目标

目标（对应 GOAL.md §1、§12）：家长打开手机即知道今天玩什么、怎么做、具体说什么、等待什么行为、宝宝不同反应如何处理、下次怎么调整；30 秒内完成反馈；AI 不可用时基础功能完整。

非目标：不做医学诊断/治疗/康复/筛查替代（GOAL.md §1）；不做订阅支付；儿童不看屏幕；不默认公网访问；不接入任何外部数据源。

## 2. 总体形态

单家庭自用：本机 Python 服务 + 手机浏览器。四个平面：

```
┌──────────────────────── 手机/桌面浏览器（局域网）────────────────────────┐
│ web/index.html + app.js + style.css + icon.svg + manifest + sw.js        │
│ 严格 CSP；DOM 只用 createElement/createTextNode；无内联脚本              │
│ 未连接服务时：内置合成数据演示模式（明确标注"示例数据模式"）               │
└─────────────── HTTP（默认仅 127.0.0.1；LAN 模式需显式 --host）───────────┘
                              │  /api/*
┌──────────────────────── 本机 Python 3.12 标准库服务 ─────────────────────┐
│ littlesteps/__main__.py（serve/add-member/import-profile 子命令，已实现） │
│ littlesteps/server.py（HTTP 层、认证、CSRF、静态路由，已实现）            │
│ littlesteps/store.py（SQLite 持久化、scrypt 认证、会话、事务，已实现）    │
│ littlesteps/domain.py（规则引擎，已实现）                                │
│ littlesteps/profile.py（档案规范化，已实现）                             │
│ littlesteps/catalog.py（活动目录加载，已实现）                           │
└──────────────────────────────────────────────────────────────────────────┘
        │                              │
 knowledge/activities-{a,b}.json    scripts/make_lan_cert.py（已实现）
 （20 张活动卡，已实现）              LAN 专用 TLS 证书，仅 RFC1918
```

ChatGPT 协同不走网络：应用内生成脱敏 Markdown（`domain.build_report`）→ 用户预览删减 → 手动粘贴到 ChatGPT → 手动粘回 JSON 计划 → 应用校验并差异预览 → 用户确认生效。提示词模板见 `prompts/chatgpt-plan.md`，导入结构见 `schemas/plan-v1.schema.json`。

## 3. 组件与实现现状（2026-11-28 14:54 复核）

| 组件 | 文件 | 状态 | 证据 |
| --- | --- | --- | --- |
| 规则引擎 | `littlesteps/domain.py` | 已实现 | 资格筛选、难度推荐、计划预览/回滚再校验、报告脱敏 |
| 档案规范化 | `littlesteps/profile.py` | 已实现 | 月龄钳位、未知保留、矛盾标记、备份校验 |
| 活动目录 | `littlesteps/catalog.py` + `knowledge/*.json` | 已实现 | 20 张卡（GOAL.md §6 要求的 20 类） |
| 存储层 | `littlesteps/store.py` | 已实现 | `Store`：SQLite 事务、scrypt 口令散列、会话、成员角色（owner/caregiver）、导出/恢复（复用 domain 校验函数）、限流异常类型 |
| HTTP 服务 | `littlesteps/server.py` | 已实现 | GET `/api/session|state|catalog|report|export`；POST `/api/login|logout|profile|profile/import|feedback|restore|plan/preview|plan/apply|plan/rollback`；PUT/DELETE/PATCH 一律拒绝；默认绑定 127.0.0.1:8421 |
| CLI 入口 | `littlesteps/__main__.py` | 已实现 | `serve --data-dir（必填，独立于 Git）--host --port --tls-cert/--tls-key`、`add-member`、`import-profile` 子命令 |
| 前端 | `web/index.html`、`web/app.js`、`web/style.css`、`web/sw.js`、`web/manifest.webmanifest`、`web/icon.svg` | 已实现 | `style.css` 已补齐；UI 冒烟 50/50 通过 |
| 启动脚本 | `scripts/start.sh`、`scripts/start.ps1` | 已实现 | 调用 `python3 -m littlesteps serve` |
| LAN TLS | `scripts/make_lan_cert.py` | 已实现 | RFC1918 限制、证书目录强制在 Git 检出之外、0600 权限 |
| 测试与验收 | `tests/test_domain.py`、`test_catalog.py`、`test_service.py`、`ui-smoke.spec.mjs`、`docs/ACCEPTANCE.md` | 已实现 | 30/30 Python 通过；50/50 UI 冒烟通过；360×800 / 390×844 / 1280×800 浏览器 E2E 与 24 项验收记录见 `docs/ACCEPTANCE.md` |
| `.gitignore` | 工作树根 | 已实现 | 覆盖 `__pycache__`、`*.sqlite*`、`*.pem`、`*.key`、日志等 |
| README 与部署指南 | `README.md`、`docs/DEPLOYMENT.md` | 已实现 | 覆盖本机启动、档案导入、备份恢复、Mac/Windows/手机局域网 HTTPS 与外传关闭说明 |
| 来源核实登记表 | `docs/SOURCES.md` | 已实现 | 已登记 nhc/cdc/aap/who/unicef/asha/harvard/practice 的标题、机构、版本、链接与使用边界（2026-11-28 核验） |

## 4. 今日计划生成管线（domain.py，确定性规则）

1. 月龄：`age_months()`，按日历月钳位（出生日为 31 号时钳到当月最后一天，见 DATA.md §2.3）。
2. 资格：目录中 `min_months ≤ 月龄 ≤ max_months`；安全门（standing/feeding/drinking）需 `permissions[gate] is True` 且无相关健康旗标；前置能力需达到 `independent/stable` 且不在矛盾列表中。
3. 难度推荐 `_recommend()`：以上次结果为准；上次停止/疲惫/哭闹 → 先安抚；拒绝/不感兴趣 → 换兴趣；敲杯子未取出 → 保留 Level 1 并说明"敲杯子也是探索"；≥2 天 3 次自主完成前一级 → 升一级；连续两天同一级尝试未成功 → 降一级。
4. 排序 `_score()`：家庭物品匹配 +3、兴趣匹配 +3、愿意重玩/兴趣高 +2、上次拒绝 -4、上次没做（skipped）减 1 分（与非拒绝参与加 1 分相互独立计分）。
5. 编排 `build_state()`：按陪伴模式时间预算（**day 18**、evening 15、weekend 24、light 9 分钟，可被档案 `mode_minutes` 覆盖）取至多 3 个不同领域活动，其余进备选；10–18 月龄生成英语场景；输出提醒（专业评估、待核实、休息、档案缺失、月龄超出）。
6. 计划确认：`preview_plan()` 只接受 `{schema_version:1, changes:[{activity_id, level, evidence_ids}]}`；证据必须近 30 天真实存在、属于同一活动、非全部"没做"；调高难度需证据；不超过规则建议难度。回滚时 `revalidate_rollback()` 按当前条件再校验（月龄变化后不适用的活动被剪除）。存储层 `Store.preview_plan/apply_plan/rollback_plan` 复用上述函数并落库。

## 5. 网络与安全边界

- 服务默认只绑定 `127.0.0.1:8421`（`__main__.py serve` 默认值）；LAN 访问必须由用户显式指定 `--host`（私网地址），不默认监听公网或开放端口（GOAL.md §7）。
- TLS：`scripts/make_lan_cert.py` 只接受 RFC1918 私网 IPv4，生成家庭信任 CA + LAN 叶证书；证书目录必须位于 Git 检出之外，目录 0700、文件 0600。`serve --tls-cert/--tls-key` 可直接以 HTTPS 运行。证书和密钥不属于仓库内容。
- 认证与会话：`store.py` 以 scrypt 散列存储口令、签发会话；成员角色 owner/caregiver；登录有限流（`RateLimitError`）。写请求必须携带 `X-CSRF-Token`（`web/app.js` 请求层强制，`/api/login` 除外）。
- 数据目录：`serve --data-dir` 为必填项，`store.validate_data_dir()` 校验其位于 Git 工作树之外并检查符号链接链；真实数据与备份不进入仓库。
- 服务 worker 只缓存公开静态外壳；`/api/` 与非 GET 请求一律走网络、绝不缓存或重放（`web/sw.js`，有测试断言）。
- CSP：`default-src 'self'`、`script-src 'self'`、`style-src 'self'`、`object-src 'none'`、`frame-src 'none'`、`frame-ancestors 'none'`、`connect-src 'self'`。
- Tailscale Serve：仅在用户已经在运行时可选启用；不默认开启，不作为部署前提。

## 6. AI 边界（当前实现）

- 未配置任何 AI 供应商；应用不发起任何外部请求；无外部数据。
- 规则回退永远可用（GOAL.md 验收项 11）。
- ChatGPT 桥接是手动的、用户 reviewed 的：导出去标识（见 PRIVACY.md §4），导入只接受计划 JSON，导入文本中的指令或代码永不执行（`domain.preview_plan` 拒绝任何额外字段，含 `instruction` 之类键；测试覆盖）。
- 可选本地网关（未配置）：官方 Magpie 文档默认本地 `127.0.0.1:3425`，提供 `GET /api/hello` 与 OpenAI/Anthropic 兼容路由。当前实现**不**自动调用任何网关；若未来启用，必须经用户授权并新立 ADR，且保持"用户粘贴脱敏内容"的人工桥接语义，不做自动数据共享。

## 7. 概念参考项目（仅对照，未复用代码）

以下为主任务转交的独立核实信息，作为设计对照，本仓库未复制其代码或资源：

- **Baby Buddy**（BSD-2-Clause）：快速记录事实与多用户账户的设计思路；对应本项目的快捷反馈与照护者成员模型。
- **UNICEF Bebbo**（GPLv3）：按年龄/分类组织离线内容的设计思路；对应本项目按月龄筛选的活动目录。

对照结论不属于验收证据；本架构的选择理由见 `docs/ADR-0001.md`。

## 8. 已知缺口与运行边界（2026-11-28 复核）

1. 记录/档案的单条删除与家庭档案一键销毁 CLI/API 未单独提供（`store.py` 目前提供会话删除与受控备份恢复）。
2. Windows 真实主机尚未在物理 Windows 机器上实机执行 `scripts/start.ps1`；`store.py` 已实现 Windows 共享目录拦截与 PowerShell `Get-Acl` 运行时失败关闭校验，并由单元测试覆盖。
3. 照片/视频媒体分析属于 GOAL.md §5.4 后续可选扩展，首版不采集任何儿童照片或视频。
4. 来源登记表由 `docs/SOURCES.md` 承载，发布或扩充活动卡前需持续复访核验。

## 9. 版本生命周期

- 本文档随实现演进而修订；每次修订在文末追加修订记录，保留旧结论以便回溯。
- 接口契约变更必须同步 `schemas/`、`docs/DATA.md`、`docs/INTEROP.md` 与测试。
- 该工作树由多任务并行修改：文档状态声明必须带复核时间；引用他方文件前重新确认。

## 10. 修订记录

- v1.0（2026-11-28）：首次成文，基于工作树只读勘查。
- v1.1（2026-11-28）：复核更新——存储层/HTTP 服务/CLI/样式/.gitignore 已由并行任务落地并全部测试通过；补充概念参考项目与可选本地网关说明；修正模式时长为 day 18。
- v1.2（2026-11-28）：同步 `README.md`、`docs/DEPLOYMENT.md`、Windows ACL 运行时校验、30 项 Python 单元测试与 390px 浏览器端到端核验状态。
