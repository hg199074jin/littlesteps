# LittleSteps 数据字典

- 版本：v1.0（2026-11-28）
- 依据：`littlesteps/profile.py`、`littlesteps/domain.py`、`littlesteps/catalog.py`、`knowledge/activities-{a,b}.json`、`web/app.js`（演示契约）、`tests/test_domain.py`
- 机器可读契约：`schemas/plan-v1.schema.json`、`schemas/feedback-export-v1.schema.json`；互操作说明见 `docs/INTEROP.md`

## 1. 范围

本文档只描述**当前实现中真实存在**的数据结构与规则（2026-11-28 14:54 复核）。凡未实现的部分明确标注"未实现"，不预先声明接口。该工作树由多任务并行修改，引用前请重新核对源码。

## 2. 家庭档案（Profile）

档案分两层：规范化字段（`PROFILE_FIELDS`）与原始问卷（`_original`，逐字保留，含未知与矛盾，供回溯）。`normalize_profile()` 接受两种入口格式：扁平字段或 `{"child": {...}, "family": {...}}` 交接格式（`_intake_fields` 做键映射，`uncertainties` 映射为 `conflicts`）。

### 2.1 字段表

| 字段 | 类型与限制 | 说明 |
| --- | --- | --- |
| `birth_date` | `YYYY-MM-DD`，不得晚于今天 | 动态计算月龄；未知保持未知（缺省时不猜） |
| `caregivers` | 对象或名称列表 | 祖辈白天/父母晚间/周末等照护安排 |
| `mode_minutes` | 对象，键∈{day,evening,weekend,light}，值 0–180 整数或 null | 覆盖默认模式时长 |
| `routine` / `naps` / `outdoor` / `screen` / `self_care` | 对象或 null | 作息与生活自理 |
| `interests` / `toys` / `books` | 名称列表（≤200 项，每项 ≤160 字符，去重） | 家庭已有物品，供匹配打分 |
| `languages` | 对象或 null | 双语目标，中文为主、固定英语场景 |
| `health` / `feeding_safety` | 对象或 null | 健康与进食安全注意事项（过敏、防窒息） |
| `assessment_status` | 任意保留 | 发育评估状态，未知不推断 |
| `observations` | 对象数组 | 原始观察（领域、行为、报告状态、日期、来源、帮助程度） |
| `abilities` | 对象，值∈能力状态枚举 | 各领域当前状态。**问卷/表单写入时值必须是英文枚举 slug**（`unobserved`/`not_yet`/`occasional`/`prompted`/`independent`/`stable`）；中文标签仅作前端显示。合并更新语义：`null` 值删除该键，空对象 `{}` 不清空已有能力 |
| `conflicts` | 数组 | 待核实/矛盾观察，保留并标记，不合并为结论。**只有含 `ability_id` 字符串字段的条目会阻断该前置能力及其派生别名**；纯字符串条目仅保留原文，不参与前置判定（测试 `test_report_…` 的 conflicts 断言覆盖 `ability_id` 形状） |
| `permissions` | 对象，键∈{standing,feeding,drinking}，值 true/false/null | 成人确认的安全前置；null=未确认 |
| `health_flags` | 数组，值∈健康旗标枚举 | 待观察事项 |
| `observation_date` | `YYYY-MM-DD` | 观察日期 |
| `source` | 字符串 | 观察来源 |
| `_original` | 对象（内部字段） | 原始输入逐字保留；导出报告时剔除 |

结构性约束：字符串 ≤12,000 字符，对象 ≤250 键，列表 ≤500 项，嵌套 ≤12 层；`_check()` 拒绝越界与非法 JSON 类型。档案更新（`existing` 模式）不得引入 `PROFILE_FIELDS` 之外的字段。

### 2.2 枚举

- 能力状态 `ABILITY_STATES`：`unobserved`（未观察）、`not_yet`（暂未出现）、`occasional`（偶尔出现）、`prompted`（提示后出现）、`independent`（自主出现）、`stable`（多场景稳定出现）。
- 安全门 `GATES`：`standing`、`feeding`、`drinking`。
- 健康旗标 `HEALTH_FLAGS`：`regression`、`sound_response`、`unusual_movement`、`weight_bearing`、`other_concern`、`feeding_safety`。
- 陪伴模式 `MODES` 默认分钟：`day` 18、`evening` 15、`weekend` 24、`light` 9（老人/轻量模式）。
- 能力领域 `ABILITIES`（16 项）：主动探索、社交互动、模仿、共同注意、语言理解、语言表达、有目的地爬行、稳定坐直、有支撑时舒服地坐稳、已能自己走、自行扶站、精细动作、探索与解决问题、生活自理、情绪适应、多语言互动。

### 2.3 月龄计算（日历月钳位）

`age_months()`：`(年差)*12 + 月差 - (今天日 < 周年日)`，其中**周年日 = min(出生日, 当月最后一天)**。因此 1 月 31 日出生者在 2 月只有 28/29 天的月份，周年日被钳到当月最后一天：2023-01-31 出生，2024-02-27 为 12 个月，2024-02-28（闰年最后一天）起为 13 个月。测试证据：`test_short_month_anniversary_is_clamped_to_last_day`。出生日期晚于今天返回 None（不推断）。报告中的月龄只以区间出现（"10–11"/"12–18"/"未提供"），不输出具体生日。

## 3. 行为反馈记录（Feedback）

### 3.1 字段（`FEEDBACK_FIELDS`）

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `activity_id` | 字符串 | 必须存在于活动目录 |
| `activity_version` | 整数 | 必须等于目录中该卡当前版本，否则要求刷新 |
| `level` | 整数 | 必须是当前资格下适用的难度 |
| `outcome` | 枚举 | 见 3.2；七种状态彼此独立 |
| `behaviors` | 字符串数组 | ≤24 项，非空、不重复、≤128 字符；必须是该难度已定义的行为 ID；"没做"时不得记录行为 |
| `flags` | 字符串数组 | ≤6 项，必须是健康旗标枚举值 |
| `seconds` | 整数或 null | 0–3600 |
| `note` | 字符串 | ≤1000 字；导出报告时剔除（前端输入框与校验同为 1000 字上限） |
| `help` / `interest` / `mood` / `retry` | 枚举 | 见 3.2 |

一致性规则：`independent` 时 `help` 必须为 `none`；`helped` 时必须选择帮助类型；`skipped` 时不得有行为。

### 3.2 枚举

- 结果 `OUTCOMES`：`skipped` 没做、`not_interested` 不感兴趣、`refused` 拒绝、`attempted` 尝试未成功、`helped` 帮助后完成、`independent` 自主完成、`stopped` 中途停止。`ATTEMPTED = {attempted, helped, independent}` 只用于"玩过"统计；没做/拒绝/不会不混同（GOAL.md 验收项 21）。
- `help`：none/verbal/gesture/physical；`interest`：unknown/low/medium/high；`mood`：unknown/calm/happy/tired/upset；`retry`：unknown/yes/no。

### 3.3 历史/备份记录附加字段（`HISTORY_FIELDS`）

`id`、`date`、`created_at`、`caregiver`、`member_id`。备份校验 `validate_historical_feedback()`：`id`/`member_id` 匹配 `[A-Za-z0-9_-]{1,128}`；`caregiver` 1–160 字符；`date` 为有效日期；`created_at` 为带时区的 ISO 时间；活动版本可旧（`1 ≤ version ≤ 当前版本`），难度 0–20；版本为当前时难度必须存在。历史记录不因月龄/健康变化而失效（测试 `test_historical_feedback_survives_changes_to_age_and_health`）。

## 4. 计划（Plans）

服务端持久化计划条目（`store.py`）：`{id, changes, created_at, parent_id, source[, rollback_of]}`（`parent_id` 指向上一版计划形成时序链；`rollback` 计划另带 `rollback_of` 指向被回滚目标；当前生效计划为 `plans[-1]`，`active_plan` 由 `get_state()/export_data()` 返回；前端演示回退另兼容 `version/reason/active`）。`changes` 每项**只有** `activity_id`、`level`、`evidence_ids` 三个字段——契约即"无自由文本"，机器可读版本见 `schemas/plan-v1.schema.json`。一次预览 1–7 项，同活动不重复；`evidence_ids` 1–30 个真实记录 ID。回滚 `revalidate_rollback()` 会按当前月龄/资格再校验，不适用的调整被剪除（测试 `test_rollback_prunes_previously_eligible_activity_after_age_change`）。

## 5. 活动目录卡（knowledge/*.json）

`catalog.py` 合并 `activities-a.json` 与 `activities-b.json`，共 20 张卡，全部 `version: 1`。字段：

| 字段 | 说明 |
| --- | --- |
| `id` / `title` / `domain` | 稳定 ID / 名称 / 领域（注意：现有卡片 domain 中英文混用，见 §8 限制） |
| `version` | 卡片版本，反馈与计划均绑定版本 |
| `min_months` / `max_months` | 适用月龄。**仅 voice-turn（你说我答）、peekaboo（躲猫猫）、shared-reading（共同阅读）三张为 10–18，是 10–11 月龄的唯一安全桥接，且均为成人引领、无站立/进食门**；其余 17 张为 12–18 |
| `minutes` | 3–10 分钟 |
| `materials` / `interests` | 物品与兴趣，供家庭匹配打分 |
| `requires` / `safety_gate` | 前置能力 / 安全门（standing、feeding、drinking 三张卡有门） |
| `goal` / `setup` / `safety` / `stop` | 目标、准备、安全注意事项、停止条件 |
| `sources` | 来源标签：asha、harvard、practice、cdc、aap、nhc |
| `levels[]` | 难度树：`level`、`title`、`requires`、`steps[]`（action/say/wait/observe/diagram）、`responses[]`（when/then 分支）、`easier`/`harder`、`behaviors[]`（id/label）、`success_behaviors`（升难度签名行为） |

规则引擎使用的推导数据：升难度需"至少两天、三次自主完成前一级"（`_successes`+`_repeated`：不同日期 ≥2、不同记录 ≥3、结果 independent、无帮助、情绪不 tired/upset、签名行为全覆盖）。

## 6. 报告导出（build_report）

输出 `{schema_version, days, markdown, summary}`；`days` 仅 7 或 30；`schema_version` 恒为 1（与 `schemas/feedback-export-v1.schema.json` 对齐）。`summary` 键：`observations`、`findings`、`focus`、`proposal`、`referral`、`insufficient`。**导出在结构上脱敏**：`observations` 只含 `id、activity_id、level、outcome、behaviors、help、interest、mood、retry、relative_day`；剔除照护者、member_id、备注、原始日期、时间戳、健康旗标、出生日期与原始问卷。机器可读版本：`schemas/feedback-export-v1.schema.json`（含合成示例）。脱敏有测试证据：`test_report_excludes_identity_and_free_text_and_includes_evidence`。

`relative_day` 为距生成日天数（≥0）；注意前端演示数据中存在 -1 的合成值，以 Python 实现为准。

## 7. 备份结构（store.py，已实现）

`Store.export_data()` 产出 `{version, schema_version, exported_at, profile, feedback, plans, active_plan}`；`Store.restore_backup()` 要求 `profile`/`feedback`/`plans` 必填、白名单外的顶层字段拒绝、**包含 `sessions` 的备份拒绝**，并复用 `validate_backup_profile()`、`validate_historical_feedback()`、`validate_historical_changes()` 逐项校验，校验不过不落库。SQLite 持久化与数据目录约束（必须位于 Git 工作树之外）见 `docs/ARCHITECTURE.md` §3、§5。

## 8. 版本生命周期与限制

- 结构变更规则：新增可选字段为 minor；重命名/收紧枚举/改含义为破坏性，必须新 `schema_version`。计划包与导出的版本号是契约的一部分（见 `docs/INTEROP.md`）。
- 限制 1：原始 JSON 中 `activities-b.json` 的 `domain` 字段使用英文键（如 `cognitive`、`motor_gross`、`language`、`english`、`self_care`、`exploration`），已在 `littlesteps/catalog.py::DOMAIN_LABELS` 加载阶段与前端 `web/app.js::domainLabel` 统一归一化为中文领域名称，"每日 3 个不同领域"据此在中文规范领域名上去重。
- 限制 2：目录 20 张卡满足 GOAL.md §6 数量要求；来源核实登记表由并行任务的 `docs/SOURCES.md` 承载（非本文档负责范围），本文不重复其内容；引用前请以该文件最新版为准。
- 限制 3：月龄区间只在报告中出现；任何"发育商/智商/落后月数"计算在本数据模型中不存在，也不允许新增。
- 限制 4：本文档结论以 2026-11-28 复核的工作树为准；存储层（`store.py`）与 HTTP 层（`server.py`、`__main__.py`）已落地并经 30/30 Python 单元测试与 50/50 前端契约测试验证；此后源码若再变化，需重新核对 §3.3、§7。
