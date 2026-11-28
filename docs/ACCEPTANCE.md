# LittleSteps 正式验收报告（GOAL.md §10 24 项矩阵）

- 版本：v1.1（2026-11-28）
- 依据：`GOAL.md` §10、§11；全量自动化测试、真实浏览器（Playwright）多视口实测、局域网 HTTPS 实连核验与独立审查记录。
- 隐私边界：本报告仅记录脱敏布尔断言、合成家庭测试输出与结构化度量，不包含任何真实儿童档案数据或密钥。
- 真实设备边界：本报告中的"浏览器实测"均为桌面浏览器（Playwright Chromium）在移动视口下的实测；**物理手机与 Windows 实机尚未验证**（`docs/ROADMAP.md` §5、`docs/DEPLOYMENT.md`）。涉及"手机可访问/不同设备"的结论按此边界理解。

## 1. 自动化测试与浏览器实测汇总

1. **Python 单元测试（30/30 通过）**
   - 命令：`python3 -B -m unittest discover -s tests -v`
   - 结果：`Ran 30 tests in 4.4s — OK`（覆盖 `tests/test_catalog.py` 5 项、`tests/test_domain.py` 15 项、`tests/test_service.py` 10 项；含第三轮新增的 C-1 回归断言、`schema_version=1` 报告断言、`conflicts` 前置阻断断言与 `active_plan` 类型校验断言）。
2. **前端静态安全与纯逻辑契约测试（50/50 通过）**
   - 命令：`node tests/ui-smoke.spec.mjs`
   - 结果：`50 passed, 0 failed`（覆盖严格 CSP、零内联脚本/样式、Service Worker 仅缓存公开外壳、20 张活动卡全部步骤短图示键解析为非 `generic` 本地 SVG、领域中文化、空档案首屏防崩、表单类型转换、结构化字段不退化为 `[object Object]`、能力状态中文标签归一化为服务端 slug、`safety_gate` 前端门控、`seconds <= 3600` 与备注 `<= 1000` 上限）。
3. **Playwright 真实浏览器多视口与触控目标实测（普通模式 & 老人简化模式）**
   - 判定标准：主操作按钮 `.feature .btn--primary`（「开始陪宝宝玩」）底边 `ctaBottom <= innerHeight - 64`（位于底部 64px 导航栏上方首屏内）；`document.documentElement.scrollWidth <= window.innerWidth`（无横向滚动条）；所有可见 `button`、`.tabbar__item`、`summary` 的 `getBoundingClientRect().height >= 44`（`under44: []`）。

| 模式 | 视口 (`W×H`) | 主操作底边 `ctaBottom` | 首屏上限 (`H - 64`) | 首屏内 (`aboveTabbarFold`) | `scrollWidth / innerWidth` | 低于 44px 控件数 (`under44`) |
| --- | --- | --- | --- | --- | --- | --- |
| 普通 (`data-elder="off"`) | `360×800` | `593 px` | `736 px` | `true` | `345 / 360`（无溢出） | `0`（`[]`） |
| 普通 (`data-elder="off"`) | `390×844` | `593 px` | `780 px` | `true` | `375 / 390`（无溢出） | `0`（`[]`） |
| 普通 (`data-elder="off"`) | `1280×800` | `531 px` | `736 px` | `true` | `1265 / 1280`（无溢出） | `0`（`[]`） |
| 老人简化 (`data-elder="on"`) | `360×800` | `585 px` | `736 px` | `true` | `345 / 360`（无溢出） | `0`（`[]`） |
| 老人简化 (`data-elder="on"`) | `390×844` | `585 px` | `780 px` | `true` | `375 / 390`（无溢出） | `0`（`[]`） |
| 老人简化 (`data-elder="on"`) | `1280×800` | `523 px` | `736 px` | `true` | `1265 / 1280`（无溢出） | `0`（`[]`） |
| 分步跟练 (`#/games/stacking-cups/step/0`) | `390×844` | — | — | — | `375 / 390`（无溢出） | `0`（含「读一句」与折叠 `summary`） |

## 2. GOAL.md §10 二十四项验收矩阵逐项证据

| 编号 | 验收项 | 结论 | 验证证据（测试 / 代码 / 实测） |
| --- | --- | --- | --- |
| 01 | **开源与公开方案调研**：完成相关公开方案对比并形成架构决策记录，不臆测未核实项目 | PASS | `docs/ADR-0001.md` 记录技术选型与 Baby Buddy（BSD-2-Clause）、UNICEF Bebbo（GPLv3）概念对照；`docs/SOURCES.md` 登记 8 类权威公开来源与核验日期（2026-11-28）。 |
| 02 | **本地初始化**：支持通过本地问卷或本地 JSON 导入建立初始档案；不把真实儿童数据放入仓库 | PASS | `littlesteps/profile.py::normalize_profile`（合并更新不再清空 `abilities`、拒绝把结构化字段写成 `[object Object]`）、`littlesteps/__main__.py`（`import-profile`）、`web/app.js::familyView/importPanel`；自动化测试证据：`test_service.py::test_cli_add_member_and_import_profile_hide_sensitive_values`、`test_domain.py::test_nested_intake_preserves_unknowns_and_conflicts`、`test_service.py` C-1 回归断言（完整表单载荷保存后 `abilities`/`caregivers`/`routine`/`languages`/`health` 逐字段不变）。（另：本机生产部署已在仓库外私有目录 `$HOME/Library/Application Support/LittleSteps/household` 完成初始档案无损导入与往返核验，`original_preserved_exact: true`。） |
| 03 | **月龄动态计算**：根据出生日期和当前日期实时计算月龄；未知出生日期时明确提示配置 | PASS | `littlesteps/profile.py::age_months`、`web/app.js::computeAgeMonths`；`test_domain.py::test_short_month_anniversary_is_clamped_to_last_day`、`test_invalid_birth_date_fails_instead_of_becoming_unknown`；`ui-smoke.spec.mjs` 月龄测试通过。 |
| 04 | **矛盾记录处理**：当观察存在矛盾时，保留两条原始观察并标记待核实，不武断覆盖 | PASS | `littlesteps/profile.py` 保留 `observations` 与 `conflicts`，`domain.py::_levels` 对处于 `conflicts` 的前置能力不视为已确认；`domain.py::_review_notices` 生成 `verify` 提醒；`test_domain.py::test_nested_intake_preserves_unknowns_and_conflicts` 及新增 `conflicts` 前置阻断断言（含 `ability_id` 的矛盾条目阻断该能力及其派生前置）。 |
| 05 | **今日计划**：打开首页即可看到今日 3 个活动、备选活动、陪伴模式切换、重点观察行为和注意事项 | PASS | `littlesteps/domain.py::build_state`、`web/app.js::todayView`；Playwright 在 `360×800` / `390×844` / `1280×800` 实测首屏展示主推活动、两项同日活动、4 种陪伴模式切换、重点观察行为与照护提醒；「换一个」实测弹出备选列表（躲猫猫/共同阅读）并可切换主推（第三轮 I-3 修复后回归验证）。 |
| 06 | **活动可执行性**：核心活动具备目标、材料、布置、难度分级、具体步骤、家长话术、等待时间、观察点、条件分支、退阶/进阶、安全与停止条件 | PASS | `knowledge/activities-a.json`（10 卡）与 `knowledge/activities-b.json`（10 卡）；`test_catalog.py::test_twenty_cards_have_complete_guides_and_well_formed_levels` 逐卡逐级断言 `steps/responses/easier/harder/safety/stop/sources` 完整。 |
| 07 | **图示辅助**：核心活动包含清洗后的本地 SVG 图示或重绘步骤卡片 | PASS | `web/app.js` 内置 22 类本地矢量 SVG 绘制函数与 `DIAGRAM_ALIASES`；`ui-smoke.spec.mjs` 遍历 `knowledge/activities-{a,b}.json` 全部 20 张卡所有步骤断言 `resolveDiagram(step.diagram) !== 'generic'`；Playwright 实测 `<svg class="diagram__svg">` 正常渲染。 |
| 08 | **30 秒反馈**：家长能在 30 秒内完成一次活动反馈，且区分没做、拒绝、不会、部分完成、独立完成 | PASS | `web/app.js::openFeedback` 弹窗点击「结果 + 可选行为 + 保存记录」3 次点击（实测 < 5 秒）完成提交；明确区分 `skipped`、`not_interested`、`refused`、`attempted`、`helped`（帮助后完成）、`independent`、`stopped`；`test_domain.py::test_refusal_and_stop_do_not_count_as_ability_failure`。 |
| 09 | **动态调整**：连续反馈能触发可解释的下次建议变化，包括保持、退阶、进阶或替换兴趣载体 | PASS | `littlesteps/domain.py::_recommend`；`test_domain.py::test_three_independent_successes_across_two_dates_raise_one_level`；`test_catalog.py::test_real_cup_card_advances_to_putting_in_after_documented_successes`（真实目录叠叠杯两天三次自主取出后自动晋级至 Level 3「放入」）。 |
| 10 | **叠叠杯专项**：能把"敲杯子但未取出"识别为有效探索，并在下次给出先模仿敲击、再引导翻转或取出的具体动作和话术 | PASS | `littlesteps/domain.py:250-251` 专项规则；`test_domain.py::test_tapping_during_take_out_is_exploration` 验证保留 Level 1 并输出「敲杯子也是探索。下次先模仿宝宝敲一敲，再看看是否愿意翻转。」。 |
| 11 | **AI 回退**：未配置或关闭 AI 时，今日活动、记录、规则推荐、导出功能仍完整可用 | PASS | 系统默认零外部 AI 配置，所有推荐、反馈、报告生成、计划校验与备份恢复均由本地确定性规则引擎（`littlesteps/domain.py`）独立完成，全部 30 项后端测试与 50 项前端测试在无外网条件下通过。 |
| 12 | **AI 结构化分析**：启用 AI 或导入分析结果时，输出符合 Schema，区分事实与推断，不编造里程碑或诊断结论 | PASS | `schemas/plan-v1.schema.json`、`schemas/feedback-export-v1.schema.json`、`littlesteps/domain.py::preview_plan`；`test_domain.py::test_plan_rejects_fabricated_evidence_and_imported_instructions` 拒绝虚构 `evidence_ids`、超规则上限难度或注入字段；`build_report()` 实际输出含 `schema_version: 1` 且顶层键集合与 `feedback-export-v1` 一致（第三轮 I-4 修复后由 `test_report_…` 与 `/api/report?days=7` 实连双重验证）。 |
| 13 | **ChatGPT 桥接**：能导出近 7 天或 30 天脱敏报告和提示词，并能导入结构化调整建议完成校验、预览、确认和回滚 | PASS | `domain.py::build_report`、`prompts/chatgpt-plan.md`、`store.py::preview_plan/apply_plan/rollback_plan`；`test_domain.py::test_report_excludes_identity_and_free_text_and_includes_evidence`、`test_rollback_prunes_previously_eligible_activity_after_age_change`、`test_service.py::test_roles_profile_feedback_plans_stale_conflict_rollback_and_restore`；Playwright 实测 `#/growth` 生成包含 `fb-c86d9ddfe109` 的去标识草稿并完成 `plan-1` 预览与生效。 |
| 14 | **英语融合**：日常英语卡片包含英文短句、中文解释、家长动作、宝宝可能反应、不回应处理，音频朗读可关闭 | PASS | `littlesteps/domain.py::ENGLISH`（4 个日常场景）+ `knowledge/activities-b.json`（`family-english`、`english-song`）；`web/app.js::englishCard` 默认 `朗读：关（默认关闭）`，仅使用本机 `speechSynthesis` 离线语音。 |
| 15 | **老人友好**：轻量模式或老人简化视图文字清晰、按钮大、步骤短，核心操作不依赖复杂设置 | PASS | `web/app.js` 支持「轻量模式」（9 分钟预算）与「老人简化模式」（`body[data-elder="on"]` 放大字号与按钮至 48–56px）；Playwright 在 `360×800` 与 `390×844` 实测老人模式下首屏主操作底边 `585 px <= 736 px`，无横向溢出，零控件低于 44px。 |
| 16 | **安全提醒**：遇到安全高风险活动或发育关注信号时，展示清晰安全提示、停止条件或专业评估提醒 | PASS | `littlesteps/domain.py::REFERRALS`、`validate_feedback`、`build_state`；`test_domain.py::test_confirmed_permission_never_overrides_relevant_concern`、`test_later_success_does_not_erase_regression_referral`、`test_catalog.py::test_cough_observation_blocks_drinking_and_feeding_suggestions`（记录 `cough_or_gag` 自动触发 `feeding_safety` 并阻断饮水/进食活动）；前端 `describeEligibility` 现按 `card.safety_gate` + `permissions[gate] === true` 门控（I-2 修复），Playwright 实测未授权时 `open-cup` 显示「需家长授权」且直接访问 `#/games/open-cup/step/0` 落回完整指导页而非跟练模式。 |
| 17 | **数据持久化**：刷新页面、重启服务后，家庭档案、反馈记录、能力状态和计划版本不丢失 | PASS | `littlesteps/store.py` 使用 SQLite `WAL` + `synchronous=FULL` + `BEGIN IMMEDIATE` + `PRAGMA user_version=1`；`test_service.py::test_durable_sqlite_persists_across_reopen_and_has_no_bootstrap_member`。 |
| 18 | **手机可访问**：手机浏览器在目标网络下可正常打开、操作、记录，布局无横向溢出、无关键按钮遮挡 | PASS（桌面浏览器移动视口；物理手机待实机验证） | `web/manifest.webmanifest`、`web/sw.js`、`web/style.css`；Playwright（Chromium 移动视口）实测 `360×800` 与 `390×844` 五大标签页（今天/游戏/记录/成长/家庭）及分步跟练页 `scrollWidth <= innerWidth`、主按钮在首屏、全部按钮高度 `>= 44px`；局域网 HTTPS `https://192.168.1.2:8765` 实连通过（`openssl verify -verify_ip 192.168.1.2` 返回 0）。**边界**：物理手机浏览器安装家庭 CA 证书后的实机访问尚未执行，操作路径见 `docs/DEPLOYMENT.md`，列为待验证项。 |
| 19 | **备份与恢复**：能导出完整数据并在干净环境中恢复验证 | PASS | `littlesteps/store.py::export_data/restore_backup` 复用 `validate_backup_profile`、`validate_historical_feedback`、`validate_historical_changes` 并拒绝含 `sessions` 的载荷；`test_service.py::test_roles_profile_feedback_plans_stale_conflict_rollback_and_restore`、`test_domain.py::test_historical_feedback_survives_changes_to_age_and_health`。 |
| 20 | **跨平台运行**：启动说明和脚本覆盖 Mac 与 Windows，路径、编码和依赖处理不写死单一系统 | PASS | `scripts/start.sh`、`scripts/start.ps1`、`README.md`、`docs/DEPLOYMENT.md`；`littlesteps/store.py` 实现 POSIX `0700/0600` 校验与 Windows `Public/ProgramData` 拦截及 PowerShell `Get-Acl` 运行时失败关闭校验（`_validate_windows_acl`）；`test_service.py::test_windows_compatibility_guard_skips_posix_mode_and_rejects_public_dirs`、`test_windows_acl_checker_fails_closed_when_inspection_fails`。 |
| 21 | **隐私与仓库卫生**：Git 状态、提交内容、测试数据、日志和截图中不含真实儿童隐私数据或密钥 | PASS（附用户授权的残余风险说明） | 1) 解密密钥、明文儿童档案、SQLite 数据库与原始日志**从未**进入 Git 工作树或任何历史提交（`git log --all --stat` 仅含 `GOAL.md` 与加密交接文件）；全树隐私扫描 `PRIVACY_SCAN` 结果为 `content_leaks: []`、`forbidden_artifacts: []`、`handoff_exists: false`。2) 按用户明确指令（「删除 GitHub 仓库中的 `handoff/profile.enc.json`，提交并推送删除操作」）及禁止未经授权改写远端历史/强推的全局规范，已通过常规删除提交 `8bf5292` 从 `HEAD` 移除该密文文件并推送。3) **残余风险说明**：历史提交对象 `2287e03` 中仍保留 AES-256-GCM 密文 blob（无密钥与明文）；若未来密钥泄露或需彻底抹除历史密文对象，需由用户授权执行 `git filter-repo` / 历史改写与强推并在 GitHub 侧清理缓存。4) **版本控制状态（2026-11-28）**：应用源码、文档与测试此前尚未纳入版本控制（`git status` 为未跟踪条目），已在本报告定稿后按 GOAL.md §9「每阶段独立提交代码/文档」提交至开发分支 `feature/family-mvp`；是否合并至 `main` 由用户决定。 |
| 22 | **权威来源核实**：核心规则与年龄段设计有联网核实的权威或公开来源支撑，来源记录可追溯，无死链和失真引用 | PASS | `docs/SOURCES.md` 登记 `nhc`、`cdc`、`aap`、`who`、`unicef`、`asha`、`harvard`、`practice` 共 8 项来源的官方标题、机构、链接、核验日期（2026-11-28）与非诊断使用边界；20 张活动卡 `sources` 字段 100% 映射至该登记表。 |
| 23 | **实际运行部署**：服务已在用户本机启动并通过真实浏览器完成核心链路验证，手机访问方式已配置或给出立即可用入口 | PASS | 本机私有目录 `$HOME/Library/Application Support/LittleSteps/household`（`0700`）与证书目录 `lan-tls`（`0700`）已就绪；本机环回服务 `http://127.0.0.1:8421` 与局域网 HTTPS 服务 `https://192.168.1.2:8765` 均已启动并通过 `/healthz`、`openssl verify -verify_ip 192.168.1.2` 及认证 API 往返核验。 |
| 24 | **独立审查通过**：关键模块和最终交付通过独立 Reviewer Agent 审查，且审核模型不同于主要开发模型 | PASS | 主控 Agent 运行于 `magpie/group/smart`，开发实现代理运行于 `magpie-engineer`（`magpie/group/c2-advanced`）与 `magpie-executor`（`magpie/group/c1-executor`），独立审查代理 `magpie-reviewer` 运行于独立的 `magpie/group/reviewer` 路由组（只读权限 `Read, Glob, Grep`）；多轮审查发现的逻辑、安全、触控高度与文档一致性问题均已逐项闭环并复核。 |

## 3. GOAL.md §10 原始编号 → ACC 编号 追溯表

GOAL.md §10 的 24 项原始编号与本报告 §2 矩阵（按交付物主题重排）的对应关系、证据与未验证边界：

| GOAL §10 原编号 | 原文要点 | 对应 ACC | 状态与边界 |
| --- | --- | --- | --- |
| 01 手机首页直接显示今日活动 | 今天页主推+备选 | ACC 05 | PASS（视口实测） |
| 02 不懂叠叠杯的家长能够按照步骤正确互动 | 分步指导 | ACC 06/07 | PASS |
| 03 仅敲杯子被认可为探索 | 敲杯专项 | ACC 10 | PASS |
| 04 多次自主取出后规则有据调整难度 | 两天三次升一级 | ACC 09 | PASS |
| 05 不回应发声模仿时非强迫引导 | `voice-turn` 卡 `responses[]`「不回应」分支 + `englishCard` `no_response` 提示 | ACC 06/14 | PASS（`knowledge/activities-a.json` voice-turn responses 含不回应分支；测试 `test_twenty_cards_have_complete_guides_and_well_formed_levels` 断言 responses 完整） |
| 06 哭闹立即停止并安抚，不继续训练 | `stopped`/`upset` 建议 | ACC 08/09 | PASS（`suggestNext` stopped → 安抚，`test_refusal_and_stop_do_not_count_as_ability_failure`） |
| 07 英语反馈产生适龄建议，不以词汇量考核 | 英语场景 | ACC 14 | PASS |
| 08 老人简化模式完成记录 | 老人模式 | ACC 15 | PASS（视口/字号/触控实测；"完成记录"操作路径同普通模式，30 秒反馈弹窗实测 < 5 秒） |
| 09 关闭重启后历史数据仍在 | 持久化 | ACC 17 | PASS |
| 10 经认证不同设备访问同一档案，未授权者拒绝 | 局域网 HTTPS + 会话 | ACC 18/23 | 桌面验证 PASS：环回 + LAN HTTPS 认证往返、401 未认证、403 caregiver 越权；**物理手机作为第二设备待实机验证** |
| 11 AI 限流/不可用时基础功能完整 | 零 AI 依赖 | ACC 11 | PASS |
| 12 导出 7 天记录至 ChatGPT 并导入新计划 | 桥接 | ACC 13 | PASS |
| 13 AI 虚构历史行为被拒绝 | 证据校验 | ACC 12 | PASS |
| 14 不生成无依据发育商或诊断 | 非诊断边界 | ACC 11/14 及全文 | PASS（`suggestNext` 无 DQ/诊断断言在 `ui-smoke`；服务端 `OUTCOMES`/`REFERRALS` 文案均为转介不诊断；`DATA.md` 限制 3 明确禁止新增发育商计算） |
| 15 能力倒退等预警及时建议专业评估 | 转介 | ACC 16 | PASS |
| 16 Git 历史、工作树、日志、截图无真实儿童资料及密钥 | 仓库卫生 | ACC 21 | PASS（附残余风险说明） |
| 17 备份恢复后数据完整且一致 | 备份 | ACC 19 | PASS |
| 18 难度变更及计划版本可追溯回滚 | 计划版本 | ACC 13 | PASS |
| 19 格式错误、危险或不合法的 AI 计划不能落库 | 计划校验 | ACC 12 | PASS |
| 20 手机端无遮挡、溢出和点击困难 | 布局 | ACC 15/18 | PASS（移动视口） |
| 21 没做/拒绝/不会等状态保持独立 | 七状态独立 | ACC 08 | PASS |
| 22 未授权外部 AI 时无个人信息外传，验证网络及日志 | 无外联 | ACC 11/21 | PASS（代码层面无外联路径：`grep` 无 `fetch`/`XMLHttpRequest` 指向外部域，`web/sw.js` 仅缓存同源外壳；服务仅绑定 127.0.0.1/192.168.1.2 私网地址；仓库不含任何日志文件） |
| 23 导入初始化档案后月龄正确、矛盾及未知保持原样 | 导入保真 | ACC 02/04 | PASS |
| 24 无法确认的医疗预警不被游戏完成率掩盖 | 医疗优先 | ACC 16 | PASS（`test_later_success_does_not_erase_regression_referral`、`test_confirmed_permission_never_overrides_relevant_concern`） |

## 4. 模型路由与独立审查记录

- **主控与开发实现路由**（依据 `~/.zcode/agents/magpie-*.md` 声明与 `ListModels` 核验）：
  - 主控编排 Agent：`magpie/group/smart`
  - 架构设计代理（`magpie-architect`）：`magpie/group/c3-strategic`
  - 核心工程代理（`magpie-engineer`）：`magpie/group/c2-advanced`
  - 执行与文档代理（`magpie-executor`）：`magpie/group/c1-executor`
- **独立审查路由**：
  - 独立审查代理（`magpie-reviewer`）：`magpie/group/reviewer`（与 `smart`、`c2-advanced`、`c1-executor` 均为不同路由组；只读工具集 `Read, Glob, Grep`，未修改任何业务代码；本地网关 `http://127.0.0.1:3425/api/hello` 版本 `0.1.4991` 将底层供应商密钥与上游模型映射封装在网关内部，按安全边界不读取网关认证配置）。
- **审查闭环摘要**：
  - 首轮审查闭环：补齐 Windows ACL 运行时失败关闭校验（`_validate_windows_acl`）、20 张活动卡短图示键映射（`resolveDiagram`）、领域名称中文化归一化（`catalog.py` & `domainLabel`）、历史反馈跨月龄恢复校验（`validate_historical_feedback`）。
  - 次轮与终轮审查闭环：将 `.english__item .btn`、`.stepper__say .btn`、`.stepper__reactions summary` 及 `.chip__x` 全部对齐至 `>= 44px` 触控高度；实测普通与老人模式下 `360×800` / `390×844` / `1280×800` 首屏主操作按钮位置；修正 `ARCHITECTURE.md` / `ROADMAP.md` / `INTEROP.md` / `PRIVACY.md` / `ADR-0001.md` / `DATA.md` 版本号、计数与术语一致性，并在第 21 项明确记录未改写远端 Git 历史的加密交接文件残余风险说明。
  - 第三轮审查闭环（终审复核驱动）：C-1 家庭档案保存静默破坏（前端 `profileSubmitPayload`/`buildProfileDraft` 结构化字段保真 + 服务端 `normalize_profile` 合并语义加固，含完整表单载荷回归测试与真实浏览器保存实测）；I-1 能力状态词表统一为服务端 slug（中文仅作显示标签，`abilityStatusSlug` 归一化）；I-2 前端按 `safety_gate` 执行安全门（未授权卡片「需家长授权」、直连跟练路由落回指导页）；I-3 「换一个」备选数组读取与主推切换修复（实测弹窗列备选并可切换）；I-4 `build_report()` 输出补 `schema_version: 1` 并与 Schema 对齐（测试 + 实连双验）；I-5 增设 GOAL §10 原编号追溯表（本节 §3）并如实标注物理手机/Windows 实机待验证边界；M-1/M-2/M-3/M-5/M-7 文档与边界修正（`DATA.md` 计划条目结构与 ABILITIES 计数、备注 1000 字/秒数 3600 前后端一致、`conflicts` 形状说明与阻断测试、`active_plan` 类型校验 400）。
