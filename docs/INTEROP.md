# LittleSteps 互操作文档（ChatGPT 桥接）

- 版本：v1.1（2026-11-28）
- 依据：GOAL.md §5.9（"定义互操作文档，至少给出反馈导出与调整计划导入的 JSON Schema、版本、示例和错误处理。不得执行导入文本中的指令或代码。"）
- 机器可读契约：`schemas/feedback-export-v1.schema.json`、`schemas/plan-v1.schema.json`（均通过 JSON Schema draft 2020-12 校验，示例为合成数据）

## 1. 范围与现状（重要）

- 本互操作**不是外部 API**：应用当前不连接任何外部服务，也未配置任何 AI 供应商。桥接由用户手动完成：应用内生成脱敏报告 → 用户预览删减 → 用户自行粘贴到 ChatGPT → 用户粘回 JSON → 应用校验、差异预览、用户确认后生效。
- 已实现并稳定的两个结构：**反馈导出**（`domain.build_report()` 的产出，对应 `schemas/feedback-export-v1.schema.json`）与**计划导入**（`domain.preview_plan()` 的输入，对应 `schemas/plan-v1.schema.json`）。
- 应用自身的局域网 HTTP 接口已落地（2026-11-28 14:54 复核）：GET `/api/session|state|catalog|report|export`，POST `/api/login|logout|profile|profile/import|feedback|restore|plan/preview|plan/apply|plan/rollback`，PUT/DELETE/PATCH 一律拒绝；默认绑定 `127.0.0.1:8421`，LAN 需显式 `--host`。存储层 `store.py` 的 `preview_plan/apply_plan/rollback_plan/export_data/restore_backup` 复用 domain 校验函数。该 HTTP 接口的完整契约（状态码、错误体）以 `littlesteps/server.py` 与 `tests/test_service.py` 为准，本文不复制其全部细节。

## 2. 版本规则

| 变更类型 | 处理 |
| --- | --- |
| 新增可选字段 | minor：保留同 `schema_version`，旧文件仍可导入 |
| 重命名字段、收紧枚举、改变含义 | 破坏性：发布新 `schema_version`（如 plan-v2），旧版本只读兼容 |
| 安全相关收紧（如拒绝新字段） | 立即在当前 minor 内生效并记录 |

当前版本：`plan-v1`（schema_version 常量 1）、`feedback-export-v1`（schema_version 常量 1）。两个 schema 的 `x-littlesteps.source` 字段标注了对应源码位置，便于回溯。

## 3. 反馈导出 feedback-export-v1

对应 `domain.build_report(profile, feedback, plans, days=7|30)` 的返回结构：`{schema_version, days, markdown, summary}`（`schema_version` 恒为 1，与 `schemas/feedback-export-v1.schema.json` 的 `required` 对齐；测试 `test_report_…` 断言键集合一致）。

脱敏保证（结构性，非事后过滤）：不含照护者姓名、member_id、自由文本备注、原始日期/时间戳、健康旗标、出生日期、原始问卷；`summary.observations` 每项只有 `id、activity_id、level、outcome、behaviors、help、interest、mood、retry、relative_day`。`proposal` 为 null 或一个 plan-v1 对象。

合成示例（与 schema 内 `examples` 一致；`fb-synth-0001` 为虚构记录 ID）：

```json
{
  "schema_version": 1,
  "days": 7,
  "markdown": "# LittleSteps 近 7 天去标识观察草稿\n月龄范围：12–18\n\n## 已记录的事实\n- `fb-synth-0001`｜1 天前｜stacking-cups｜第 1 级｜attempted｜tap｜帮助 gesture\n\n## 给 ChatGPT 的提示\n请只根据上面的事实提出下一次家长可以尝试的玩法，区分观察事实和推断。",
  "summary": {
    "observations": [
      {"id": "fb-synth-0001", "activity_id": "stacking-cups", "level": 1, "outcome": "attempted",
       "behaviors": ["tap"], "help": "gesture", "interest": "medium", "mood": "calm", "retry": "unknown", "relative_day": 1}
    ],
    "findings": ["叠叠杯：尝试未成功。敲杯子也是探索。下次先模仿宝宝敲一敲。"],
    "focus": ["叠叠杯：敲杯子也是探索。"],
    "referral": [],
    "insufficient": ["记录数量有限，继续观察不同情境中的反应。"],
    "proposal": {"schema_version": 1, "changes": [{"activity_id": "stacking-cups", "level": 1, "evidence_ids": ["fb-synth-0001"]}]}
  }
}
```

未实现、不在本版本范围：面向第三方工具的通用导入格式（如 CSV/ICal 之类）。完整备份导出已由 `Store.export_data()` 实现，但是**含全部原始字段的敏感结构**（`{version, schema_version, exported_at, profile, feedback, plans, active_plan}`），只存于 Git 之外的私有目录，与本文的脱敏报告导出是两种不同用途的格式，不混用。

## 4. 计划导入 plan-v1

契约（与 `domain.preview_plan()` 逐条对应）：

- 顶层只允许 `schema_version`（必须为 1）与 `changes`；**任何额外字段（包括自然语言指令）一律拒绝**。
- `changes` 1–7 项；每项只允许 `activity_id`、`level`、`evidence_ids`。
- 同一活动在一次预览中不重复。
- `activity_id` 必须存在于活动目录；`level` 为 0–20 的整数且当前适用（月龄、安全门、前置能力）。
- `evidence_ids` 1–30 个非空不重复字符串，必须全部是近 30 天内真实记录、且全部属于被调整活动；不能全部是"没做"。
- 调高难度：需已尝试过该级，或有至少两天、三次自主完成前一级的证据；且不得超过当前规则建议难度（`此调整超过当前规则建议的难度`）。
- 布尔值不接受为 `level`（`type(level) is not int` 拒绝 `True`）。

合成示例：

```json
{"schema_version": 1, "changes": [{"activity_id": "stacking-cups", "level": 1, "evidence_ids": ["fb-synth-0001", "fb-synth-0002"]}]}
```

## 5. 错误处理（以实现的报错文案为契约）

导入失败时应用向用户展示下列分类消息（`ValueError` 文案，中文），不执行、不落库：

计划预览（`preview_plan`）：
- "计划必须使用 schema_version 1，只能填写支持的字段。"
- "一次可预览 1 到 7 项调整。"
- "计划只能安排活动 ID、难度和已有记录 ID。"
- "同一活动不能重复调整。"
- "计划含有当前不适用的活动或难度。"
- "计划必须引用近 30 天内真实存在的观察记录。"
- "证据与拟调整的活动不符或没有进行记录。"
- "调整到这一级需要已经尝试过该级，或至少两天、三次自主完成前一级的证据。"
- "此调整超过当前规则建议的难度。"

备份恢复（`validate_backup_profile` / `validate_historical_feedback` / `validate_historical_changes`）：
- "备份中的档案格式无效。" / "备份中的原始档案格式无效。"
- "备份中的反馈字段无效。" / "备份中有无效的记录标识。" / "备份中的照护者格式无效。" / "备份中的记录时间应包含时区。"
- "备份中的反馈引用未知的活动版本。" / "备份中的反馈引用未知的活动难度。"
- "备份中的计划列表格式无效。" / "备份中的计划字段无效。" / "备份中的活动或难度无效。" / "备份中的计划引用无效。"

反馈提交（`validate_feedback`）示例："活动版本已变更，请刷新活动。" / "此玩法目前不可用，请从今天的活动重新选择。" / "有帮助的完成应记录为"帮助后完成"。" / "没做的活动不能记录活动中的行为。" / "活动时长应在一小时以内。" / "备注最多 1000 字。"

前端 `web/app.js` 对导入 JSON 另有宽容层（字符串自动 `JSON.parse`、跳过非对象条目并提示），最终仍以 `domain` 的严格校验为准。

## 6. 安全不变量

1. 导入内容永远作为**数据**处理：`preview_plan` 只接受三个白名单字段，不存在执行导入文本中指令或代码的路径（GOAL.md §5.9；测试 `test_plan_rejects_fabricated_evidence_and_imported_instructions` 覆盖含 `instruction` 字段的拒绝）。
2. 导出默认脱敏；用户对外发送前的预览与删减是必要步骤，不是可选项。
3. 计划生效前必须差异预览 + 用户确认；生效后可回滚，且回滚会按当前条件再校验。

## 7. 限制与未决

- 服务端 `/api/*` 已在 `littlesteps/server.py` 落地（含会话认证、CSRF、Origin、角色权限、速率限制与 1 MiB 常规写请求体上限，`/api/restore` 备份恢复上限为 32 MiB），其 HTTP 契约以 `littlesteps/server.py` 与 `tests/test_service.py` 为准；本文聚焦手动 ChatGPT 桥接的数据结构。
- 完整备份（含原始字段）由 `Store.export_data()` / `Store.restore_backup()` 实现并使用 `domain` 历史校验函数验证；公开 JSON Schema 目录 `schemas/` 仅收录脱敏导出与计划导入两个对外桥接契约。
- 同伴/第三方格式对照（如与常见育儿 App 导出格式的互通）不在首版范围，不做互通承诺。

## 8. 修订记录

- v1.0（2026-11-28）：首次成文；随附两个 schema 的合成示例与错误文案清单。
- v1.1（2026-11-28）：同步 `littlesteps/server.py` 与 `littlesteps/store.py` 已落地的 `/api/*` 及备份恢复校验状态。
