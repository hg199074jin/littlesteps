# Mac、Windows 和手机部署

## Mac 本机

从源码根目录运行。用于个人档案的目录必须在 Git 之外，且归当前用户所有。若使用已存在的目录，先确认它仅用于本应用，权限为 `0700`。数据是浏览器认证交互所依赖的服务端 SQLite 数据。

```sh
DATA="$HOME/Library/Application Support/LittleSteps/home"
python3 -m littlesteps add-member --data-dir "$DATA" --name '家长' --role owner
./scripts/start.sh --data-dir "$DATA" --port 8421
```

本机默认入口 [http://127.0.0.1:8421](http://127.0.0.1:8421)。加照护者时复用 `add-member`，将角色设为 `caregiver` 并为每人单独设密码。外部服务无需配置即可使用本机规则。家长可用管理员的 **家庭** 页面导出和恢复数据。

## Mac 家庭 Wi-Fi HTTPS

在家庭路由器侧确认 Mac 的私有 IPv4 地址并将其代入。仅将应用绑定到这个 IP，手机和 Mac 使用同一家庭局域网。命令中的 `192.168.1.20` 是示例，避免将该应用端口转发到互联网。

```sh
LAN_IP=192.168.1.20
LAN_PORT=8765
TLS_DIR="$HOME/Library/Application Support/LittleSteps/lan-tls"
python3 scripts/make_lan_cert.py --address "$LAN_IP" --output "$TLS_DIR"
./scripts/start.sh --data-dir "$DATA" --host "$LAN_IP" --port "$LAN_PORT" \
  --https-origin "https://$LAN_IP:$LAN_PORT" --tls-cert "$TLS_DIR/lan.pem" --tls-key "$TLS_DIR/lan.key"
```

证书脚本只接受家庭私有 IPv4。它验证叶证书的 IP，保留手机安装所用的公开证书 `lan-trust.cer`，并清理这次签发使用的临时 CA 私钥。用 AirDrop 或已连接的数据线将 `lan-trust.cer` 传给要使用的手机。服务器私钥 `lan.key` 留在 Mac 本地。

- **iPhone** 打开证书并在「设置 → 通用 → VPN 与设备管理」安装证书描述文件，再在「设置 → 通用 → 关于本机 → 证书信任设置」对 *LittleSteps Local Trust* 启用完全信任。Safari 打开 HTTPS 地址并登录。需要快捷入口时，从分享菜单选「添加到主屏幕」。
- **Android** 在设置中搜索「安装 CA 证书」，选择该公开证书，按设备提示确认。用 Chrome 打开 HTTPS 地址并登录。系统和厂商菜单名称会有差别。
- **Mac** 可导入该公开根证书至钥匙串后用浏览器访问同一个地址。若只做连接检查，可运行 `curl --cacert "$TLS_DIR/lan-trust.pem" "https://$LAN_IP:$LAN_PORT/healthz"`。`{"ok": true}` 表示 HTTPS 服务可访问。应用的儿童数据仍需登录。

若 Mac 的 IP 变动或证书过期，以新目录重新签发并更新启动参数，再在设备上更新信任证书。应用关闭或 Mac 离线时，手机只可打开已经缓存的界面。连回 Mac 才能查看和记录家庭数据。

可将已经运行的私有 HTTPS 代理配置到环回端口，向后端传递可信 `Host`，并用 `--https-origin` 声明该精确来源。用 Tailscale 时，使用私有 Serve。应用的账号认证仍然有效。

## Windows

在 PowerShell 中确认 Python 3.12 或更高版本，数据目录使用当前用户的 `LocalAppData` 位置。为目录设置当前用户私有 ACL，并检查父目录没有宽松写入权限。下面的 `icacls` 示例用于自行新建的 LittleSteps 专用目录。先查看本机账户和管理员策略，保留管理员所需的恢复权限。

```powershell
py -3 --version
$Data = Join-Path $env:LOCALAPPDATA 'LittleSteps\home'
New-Item -Path $Data -ItemType Directory -Force | Out-Null
$Me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls $Data /inheritance:r /grant:r "${Me}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F'
icacls $Data
py -3 -m littlesteps add-member --data-dir $Data --name '家长' --role owner
.\scripts\start.ps1 --data-dir $Data --port 8421
```

若启用家庭 HTTPS，请使用已安装的 OpenSSL、`scripts/make_lan_cert.py` 和上述同样的服务参数。Windows 实机和不同手机厂商的证书菜单须在实际设备验收。

## 恢复与运行记录

优先使用 **家庭 → 下载备份** 创建一致的 JSON 快照。恢复需要管理员确认并验证记录和引用，原账号凭据留在已安装的本机服务中。备份、证书私钥、SQLite 文件和原始档案都使用系统用户私有目录。备份可能包含完整儿童记录，请通过设备加密或经过授权的加密备份保护。

服务仅输出启动和通用状态。定位连接问题时，先查当前 IP、监听端口和证书，再到登录页查看会话。勿把家庭界面截屏、备份、密码或私钥交给外部协作者。独立复现问题请使用合成家庭和单独的数据目录。
