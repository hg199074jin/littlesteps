# LittleSteps 迭代路线图

- 版本：v1.2（2026-11-28 复核更新）
- 状态基线：以 **2026-11-28 14:54 工作树实跑** 为准；该工作树由多任务并行修改，后续变化需重新复核并在文末记录。

## 0. 渐进发布策略（范围治理）

- **首版目标月龄 12–18 月龄**：目录 20 张卡中 17 张的适用区间为 12–18。
- **10–11 月龄安全桥接仅 3 项、且全部为成人引领、无站立/进食安全门**：voice-turn（你说我答）、peekaboo（躲猫猫）、shared-reading（共同阅读）。证据：三张卡 `min_months` 为 10，其余卡片为 12（`knowledge/activities-*.json`）。月龄超出 10–18 时，`build_state()` 只提示"活动库以 12–18 月龄为主，另有少量 10–11 月龄成人带领活动"，不生成不适配活动。
- 0–6 岁扩展、英语专项扩展、媒体功能均为后续版本，不在首版范围（GOAL.md §5.6、§5.7、§9）。

## 1. Phase 0：调研、ADR、数据结构、验收基线

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 技术选型 ADR | 完成 | `docs/ADR-0001.md` |
| 数据字典 | 完成 | `docs/DATA.md` |
| 隐私规范 | 完成 | `docs/PRIVACY.md` |
| 概念参考项目核实 | 完成（仅对照） | `docs/ADR-0001.md` §参考项目（Baby Buddy BSD-2-Clause、UNICEF Bebbo GPLv3，主任务转交，未复用代码） |
| 权威来源联网核实与登记表 | 已完成（并行任务） | `docs/SOURCES.md`（非本文档负责范围）：nhc/cdc/aap/who/unicef/asha/harvard/practice 的标题、机构、版本、链接、年龄与边界，2026-11-28 核验 |
| 同类开源项目深度对照 | **未完成** | 已有概念级对照（`docs/ADR-0001.md` §参考项目）；深度对照材料由主任务后续提供，在此之前不做对照结论 |
| 验收基线（24 项矩阵） | 已完成 | `docs/ACCEPTANCE.md`（24 项逐条实测与浏览器/CLI 证据） |

## 2. Phase 1：家庭 MVP

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 本地初始化问卷/JSON 导入 | 已实现 | `littlesteps/profile.py`（扁平与 child/family 两种入口、未知保留、矛盾保留）；`Store.import_profile/update_profile` |
| 今日计划（3 活动 + 备选 + 模式） | 已实现（引擎） | `domain.build_state()`；`Store.get_state()` |
| 20 类活动分步指导 | 内容完成 | `knowledge/activities-{a,b}.json`（20 卡，含 steps/responses/easier/harder/safety/stop） |
| 快捷反馈（30 秒） | 已实现 | `domain.validate_feedback()`；`Store.add_feedback()`；UI 表单见 `web/app.js` |
| SQLite 存储与历史 | 已实现 | `littlesteps/store.py`（事务、记录/计划表、会话、scrypt 认证） |
| 本地服务与启动 | 已实现 | `littlesteps/server.py`、`__main__.py`（`serve --data-dir` 必填，默认 127.0.0.1:8421）；`scripts/start.sh|ps1` |
| 导出/备份/恢复 | 已实现 | `Store.export_data/restore_backup`（复用 domain 校验；拒绝含 sessions 的备份） |
| 手机端样式 | 已实现 | `web/style.css`（2026-11-28 由并行任务补齐） |
| `.gitignore` | 已实现 | 工作树根，覆盖缓存/数据库/证书/日志 |
| README 与部署文档 | 已实现 | `README.md`、`docs/DEPLOYMENT.md` |
| 单元测试 | 30/30 通过 | `python3 -B -m unittest discover -s tests -v`（含 domain、catalog、store、server、Windows ACL 守卫） |
| 静态/UI 冒烟与浏览器 E2E | 50/50 通过 | `node tests/ui-smoke.spec.mjs` + Playwright 360×800 / 390×844 / 1280×800（普通与老人模式）真实浏览器联调，详见 `docs/ACCEPTANCE.md` |

## 3. Phase 2：动态引擎与 ChatGPT 桥接

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 前置能力/月龄/安全门筛选 | 完成 | `domain._levels()` |
| 兴趣/物品匹配与模式预算 | 完成 | `domain._score()`、`build_state()` |
| 难度调整（升/降/保持）与理由 | 完成 | `domain._recommend()`；测试覆盖"敲杯子算探索""两天三次升一级""两天连续尝试降一级" |
| 计划版本、差异预览、确认、回滚 | 已实现 | `domain.preview_plan()`、`revalidate_rollback()`；`Store.preview_plan/apply_plan/rollback_plan`；UI 见 `web/app.js` |
| 计划/导出 JSON Schema | 完成 | `schemas/plan-v1.schema.json`、`schemas/feedback-export-v1.schema.json`（jsonschema 校验与合成示例验证通过） |
| ChatGPT 提示词桥接 | 完成（手动） | `prompts/chatgpt-plan.md`；`domain.build_report()` 生成脱敏草稿 |
| AI 结构化分析（服务端） | 未实现（且当前不配置供应商） | 无 provider；规则回退为唯一在线路径 |
| 导入指令注入防护 | 完成 | `preview_plan` 拒绝额外字段；测试覆盖含 `instruction` 字段的拒绝 |

## 4. Phase 3：家庭协作

| 项 | 状态 | 证据 |
| --- | --- | --- |
| PWA 外壳（manifest + service worker） | 已完成 | `web/manifest.webmanifest`、`web/sw.js` |
| 成员角色与认证存储层 | 已实现 | `store.py`：角色 owner/caregiver、scrypt 散列、会话、限流 |
| 局域网 HTTP 访问 | 已实现（需显式 --host） | `server.py`；默认仅 127.0.0.1，LAN 需用户显式绑定私网地址 |
| 局域网 HTTPS 与多端联调 | 已完成本机与 RFC1918 HTTPS 联调 | `127.0.0.1:8421` + `https://192.168.1.2:8765`（`openssl verify -verify_ip` + 认证会话往返 + 360/390 移动视口实测，见 `docs/ACCEPTANCE.md`；物理手机安装根证书按 `docs/DEPLOYMENT.md` 操作） |
| 英语专项内容 | 部分 | `domain.ENGLISH` 4 个场景 + family-english/english-song 两张卡 |
| 玩具/绘本库 | 部分 | 档案字段存在；独立物品库 UI 未实现 |
| 周报 | 部分 | 7/30 天报告已实现；周报聚合视图未实现 |
| 媒体分析 | 后续，不在首版 | — |

## 5. Phase 4：正式验收与后续迭代边界

- 自动化与浏览器核验基线（2026-11-28）：
  1. `README.md` 与 `docs/DEPLOYMENT.md` 已完成，覆盖启动命令、本机访问地址、私有目录档案导入、手机局域网 HTTPS 证书签发与信任、备份恢复及零外部传输说明。
  2. `python3 -B -m unittest discover -s tests -v` 30/30 全部通过（含 `test_windows_compatibility_guard_skips_posix_mode_and_rejects_public_dirs` 与 `test_windows_acl_checker_fails_closed_when_inspection_fails`）。
  3. `node tests/ui-smoke.spec.mjs` 及 Playwright 390×844 手机视口端到端测试已覆盖登录、今日三项活动、分步跟练、30 秒快捷反馈、叠叠杯动态晋级、咳嗽安全门拦截、7/30 天去标识报告草稿、计划差异预览/应用/回滚及家庭备份导出。
- **版本控制状态（2026-11-28）**：应用源码、文档与测试在独立审查 APPROVE 定稿前尚未纳入版本控制（`git status` 全部为未跟踪条目）；定稿后已按 GOAL.md §9「每阶段独立提交代码/文档」提交至开发分支 `feature/family-mvp`，是否合并至 `main` 由用户决定。
- 后续版本范围（不在首版承诺）：
  1. 单条记录删除与家庭档案一键销毁 CLI/API。
  2. Windows 物理主机实机运行核验与更多手机厂商证书安装界面截图指引。
  3. 玩具/绘本独立物品库 UI、周报聚合视图、0–6 岁全年龄段扩展与可选受控媒体记录。

## 6. 下一步（Phase 5 演进顺序）

1. 实现单条记录/档案删除与备份销毁接口，并补齐对应测试。
2. 在 Windows 物理机执行 `scripts/start.ps1` 与 ACL 实机核验。
3. 扩展独立玩具/绘本库管理视图与周报趋势视图。
4. 按需评估可选本地 AI 网关 ADR（默认保持不配置、仅人工桥接去标识草稿）。

## 7. 版本生命周期

- 每 Phase 结束在本文档登记状态与证据（测试命令 + 日期 + 结果）。
- 范围变更（如提前支持 0–6 岁或启用 AI 供应商）需新 ADR 与本文档同步修订，不静默扩大。

## 8. 修订记录

- v1.0（2026-11-28）：首次成文。
- v1.1（2026-11-28）：复核更新——存储/HTTP/CLI/样式/.gitignore 由并行任务落地；早期测试基线通过；缺口清单同步收敛至 README、来源登记表、删除机制、E2E、Windows 验证。
- v1.2（2026-11-28）：同步 README、部署指南、Windows ACL 运行时校验、30/30 Python 单元测试、50/50 UI 冒烟测试、360×800 / 390×844 浏览器端到端核验结果与 `docs/ACCEPTANCE.md`。
