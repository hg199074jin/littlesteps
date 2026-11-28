# LittleSteps 小小成长

LittleSteps 帮照护者选择今天适合的游戏，照着图示、话术和等待提示陪孩子玩，记录反应，再从下一次推荐看到调整。主活动库面向 12–18 月龄，10–11 月龄有三项成人带领的入门互动。应用给家长看，宝宝跟家长玩。

## 在电脑上开始

安装 Python 3.12 或更新版本。从本项目目录运行以下命令。`DATA` 位于仓库之外，第一次运行前建立一个私有目录。创建账号时，终端会提示在本地输入密码。

```sh
DATA="$HOME/Library/Application Support/LittleSteps/home"
python3 -m littlesteps add-member --data-dir "$DATA" --name '家长' --role owner
./scripts/start.sh --data-dir "$DATA" --port 8421
```

在电脑打开 [http://127.0.0.1:8421](http://127.0.0.1:8421)。登录后打开 **家庭** 填写出生日期、时间、作息、已有物品与照护条件，也可在该页导入本地 JSON。终端导入入口如下。

```sh
python3 -m littlesteps import-profile --data-dir "$DATA" --profile /path/to/local-intake.json
```

Windows 使用 `py -3 -m littlesteps` 和 `scripts/start.ps1`。手机和其他照护者通过同一家庭网络访问，经 HTTPS 和家庭账号认证后共享档案。具体步骤、证书安装和故障检查见 [部署说明](docs/DEPLOYMENT.md)。

## 玩、记、再调整

- 在 **今天** 选择白天、晚上、周末或轻量模式。活动可按宝宝当下反应停一停、换一项或重玩。
- 打开每项活动的完整说明，或进入逐步跟练，按屏幕上的说法和图示陪玩。宝宝疲劳、哭闹、不舒服或有吃喝需要时先照护。
- 保存具体反馈后再次打开今天，查看下次建议。一次拒绝或未回应不会被当成能力不足。出现能力倒退等值得关注的情况时，应用会提示及时咨询专业人员。
- 在 **成长** 看观察、近期方向和关注事项。外部协作从去标识的 7/30 天草稿开始，先预览和删减，是否复制由家长决定。JSON 新方案经本地规则校验、差异预览和确认才能启用，也可回滚。默认服务不调用任何外部模型。[协同格式](docs/INTEROP.md)
- 在 **家庭** 用管理员账号下载完整备份，放进受保护的本地目录；恢复前先备份当前档案。记录和档案由本机 SQLite 保存。[隐私说明](docs/PRIVACY.md)

家庭观察可以帮助和医生沟通。发育筛查、诊断和个体化治疗由专业人员负责。

## 验证和设计

```sh
python3 -B -m unittest discover -s tests -v
node tests/ui-smoke.spec.mjs
```

Node 只用于前端测试。应用运行依赖 Python 标准库，生成局域网 TLS 证书时另用 OpenSSL。[正式任务书](GOAL.md) · [系统设计](docs/ARCHITECTURE.md) · [权威来源](docs/SOURCES.md) · [迭代路线](docs/ROADMAP.md)

## English

LittleSteps is a local-first activity guide for adult caregivers. It offers a 12–18 month catalog plus three adult-led introductory activities for 10–11 months. Age and safety rules filter recommendations. Stored observations steer the next activity and difficulty. A caregiver can read the full guide or follow it one step at a time.

Run Python 3.12+ from this directory. Create an owner with `python3 -m littlesteps add-member --data-dir PATH --name family --role owner`, then run `python3 -m littlesteps serve --data-dir PATH`. Use a private directory outside Git. Sign in on `http://127.0.0.1:8421`, then create or import the profile in Family settings. The optional LAN configuration requires TLS and sign-in. Android and iPhone use the same family account service, and family accounts can have distinct roles. [Deployment](docs/DEPLOYMENT.md)

Family backups and structured exports are local. The app offers a reviewable, de-identified Markdown draft for optional manual ChatGPT exchange and validates proposed plans locally. Caregiving, feedback, recommendations, and backups work with the rule engine alone. [Privacy](docs/PRIVACY.md) · [Interoperability](docs/INTEROP.md)
