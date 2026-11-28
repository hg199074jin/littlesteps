# LittleSteps 隐私与安全规范

- 版本：v1.0（2026-11-28）
- 依据：GOAL.md §3、§5.5、§7、§10；`littlesteps/domain.py`（build_report）、`littlesteps/profile.py`、`web/sw.js`、`web/index.html`、`web/app.js`、`scripts/make_lan_cert.py`
- 本文档描述约束与已实现的机制；未实现的机制明确标注。

## 1. 数据分级

| 级别 | 内容 | 规则 |
| --- | --- | --- |
| 真实儿童数据 | 家庭档案、反馈记录、照片视频（未来）、备份 | 只存在于用户本机独立目录；**禁止**进入源码、默认种子、测试、公开报告、模型日志、Git 提交、issue/PR |
| 合成数据 | 测试与演示数据 | 明确标注合成（如 `web/app.js` 演示模式、`tests/test_domain.py` 的"合成照护/合成姓名"），不代表任何真实儿童 |
| 公开知识 | 活动目录、来源标签 | 只引用公开书目与官方来源信息，不复制受保护书籍/图片/视频正文 |

未知项保持未知，不推断（GOAL.md §2）；矛盾观察保留并标记需核实。

## 2. 本地优先：无外部传输

- **当前未配置任何 AI 供应商；应用不发起任何外部请求；不接入任何外部数据源。**
- 规则回退永远可用：AI 不可用时，今日活动、记录、规则推荐、导出均工作（GOAL.md 验收项 11）。
- 与 ChatGPT 的协同是**手动桥接**：用户在应用内生成脱敏报告 → 预览删减 → 自行决定是否粘贴到外部工具。应用不代发、不记录传输范围之外的数据。
- 若未来启用外部 AI：必须用户明确授权，只传匿名最小字段，记录供应商与传输范围；未授权不得外传（GOAL.md §5.5）。

## 3. 网络边界与访问控制

- 服务默认只绑定 `127.0.0.1:8421`；LAN 访问必须由用户显式指定 `--host`（私网地址），不默认监听公网或开放端口（GOAL.md §7）。
- TLS：`scripts/make_lan_cert.py` 只接受 RFC1918 私网 IPv4，生成家庭信任 CA + LAN 叶证书；证书目录必须位于 Git 检出之外，目录 0700、文件 0600。`serve --tls-cert/--tls-key` 可直接以 HTTPS 运行。证书和密钥不属于仓库内容。
- 认证与会话：`store.py` 已实现 scrypt 口令散列、会话签发与撤销、成员角色（owner/caregiver）与登录限流；登录会话 Cookie，`credentials: same-origin`；除 `/api/login` 外的写请求必须携带 `X-CSRF-Token`（`web/app.js` 请求层强制）。
- 数据目录：`serve --data-dir` 必填，`store.validate_data_dir()` 强制其位于 Git 工作树之外并检查符号链接链。
- Tailscale Serve 仅在用户已经在运行时可选启用；不默认开启。

## 4. 报告与导出：结构性脱敏

`domain.build_report()` 生成的报告**在结构上**剔除：照护者姓名、`member_id`、自由文本备注 `note`、原始 `date` 与 `created_at`、健康旗标 `flags`、出生日期、`_original` 原始问卷。Markdown 中只出现：记录 ID、相对天数、活动 ID、难度、结果、已选行为、帮助程度。

测试证据：`tests/test_domain.py::test_report_excludes_identity_and_free_text_and_includes_evidence`（断言合成姓名、备注、出生日期不出现在 Markdown 中，且记录 ID 可追溯）。机器可读契约：`schemas/feedback-export-v1.schema.json`（其 schema 用 `additionalProperties: false` 在结构上拒绝身份字段混入）。

## 5. 服务 worker 与缓存

`web/sw.js` 只缓存公开静态外壳（index.html、app.js、style.css、icon.svg、manifest）；`/api/` 请求与非 GET 请求一律直达网络，**绝不写入或读取缓存、绝不重放**——认证流量不得被 service worker 持久化。测试证据：`tests/ui-smoke.spec.mjs` 中三项 service worker 断言。

localStorage 仅存 UI 偏好（`littlesteps.ui.v1`：模式、老人简化、朗读、报告天数），不作为唯一数据源（GOAL.md §7）；无浏览器端儿童数据持久化承诺。

## 6. 日志

- 日志不得包含密钥或个人数据（GOAL.md §5.5）。
- 导入/校验错误信息面向用户可读，但不回显档案内容原文（实现以错误分类消息为主，如"计划必须引用近 30 天内真实存在的观察记录"）。
- 本仓库不提交任何原始日志；截图与测试输出同样脱敏。

## 7. Git 卫生

- 仓库仅含：程序、合规公开知识、匿名合成数据。
- `.gitignore` 已在工作树根落地（2026-11-28 复核），覆盖 `__pycache__/`、`*.py[cod]`、`*.sqlite*`、`*.db*`、`*.pem`、`*.key`、`*.crt`、`*.cer`、`*.log`、`handoff/` 等；提交前已执行敏感词与受禁后缀全树扫描。
- 仓库当前工作树与 `HEAD` 仅包含应用源码、合规公开知识、JSON Schema、合成测试与文档；解密密钥、明文儿童档案、SQLite 数据库与原始日志**从未**写入 Git 工作树或提交历史。
- **交接密文删除与残余风险说明**：初始加密交接文件 `handoff/profile.enc.json`（仅含 AES-256-GCM 密文，不含密钥与明文）已按用户明确指令通过常规删除提交 `8bf5292` 从 `HEAD` 移除并推送至远端 `main`。遵循禁止未经授权改写远端历史与强推的安全规范，未对远端历史执行破坏性改写，因此历史提交对象 `2287e03` 仍存留该密文 blob；若用户后续需彻底清除历史密文对象或轮换密钥，可在用户明确授权后执行 `git filter-repo` 历史清理与强推。

## 8. 备份、恢复与删除

- 真实数据与备份必须放在独立于 Git 的本地目录，权限受限（GOAL.md §7）；`serve --data-dir` 强制该约束。
- 备份恢复前必须通过 `validate_backup_profile` / `validate_historical_feedback` / `validate_historical_changes` 校验，不合格拒绝落库（GOAL.md 验收项 19）；`Store.restore_backup()` 另拒绝包含 `sessions` 的备份。
- **未实现**：单条记录删除、档案删除、备份销毁机制（`store.py` 目前仅 `delete_session`）。本文档不声明其存在。

## 9. 儿童相关特殊规则

- 儿童不使用屏幕；手机由家长操作（GOAL.md §1、§8）。
- 照片/视频为后续功能：需独立授权、访问控制、存储位置与删除方式明确后才可启用（GOAL.md §5.4）；当前不采集任何媒体。
- 食物活动遵循过敏与防窒息要求，成人全程看护；音频朗读为浏览器语音合成且必须可关闭（GOAL.md §5.6）。

## 10. 同伴比较与验收声明边界

- 与同类项目/公开方案的对照：材料由主任务后续提供；在此之前，本文档及本系列文档不作任何对照结论。
- 不提前声明验收证据：任何"通过验收"的表述必须以实际执行的测试输出与独立审查结果为准（当前自动化测试基线：`python3 -B -m unittest discover -s tests` 30/30 通过、`node tests/ui-smoke.spec.mjs` 50/50 通过，详见 `docs/ACCEPTANCE.md` 与 `docs/ROADMAP.md`）。

## 11. 版本生命周期

- 隐私约束变更（网络边界、外传、缓存策略）需要在本文档追加修订记录，并在 `docs/ARCHITECTURE.md` 同步。
- 新增数据字段时，必须先回答"是否进入导出/日志/备份"，再改代码（脱敏默认拒绝，白名单放行）。

## 12. 限制

- 服务端认证（scrypt）、会话 Cookie、CSRF 校验、Origin 校验、备份导出与校验恢复均已在 `littlesteps/store.py` 与 `littlesteps/server.py` 落地；单条记录删除与家庭档案销毁 CLI/API 尚未单独提供（当前仅提供会话注销与完整备份覆盖恢复）。
- `scripts/make_lan_cert.py` 已实现并在本地非仓库私有目录完成 RFC1918 证书签发与 `openssl verify -verify_ip` 验证；不同品牌手机系统证书安装菜单差异仍需在目标设备上按 `docs/DEPLOYMENT.md` 实机确认。
