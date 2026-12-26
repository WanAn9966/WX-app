# 买家端 HTTPS 入口

仅在已有域名、服务器和对应小程序配置时使用。默认的 compose.yaml 继续只在本机提供工作台。此配置使用 [Caddy](https://github.com/caddyserver/caddy) 隔离店主与买家入口。启用 HTTPS 不会授予交易资格。

## 上线前检查

1. 将自己的域名解析到目标服务器，确认 A 和已配置的 AAAA 记录均可达。配置服务器只对买家开放 TCP 80、443，保留管理所需的独立访问方式。不要将 3217 暴露到公网。
2. 安装 Docker 和 Compose。确认 80、443 未被其他服务占用。Caddy 使用[自动 HTTPS](https://caddyserver.com/docs/automatic-https)申请和续期证书，证书与私钥保存在 gateway-data 数据卷中。
3. 通过部署环境为服务端注入 STUDY_WECHAT_APP_ID 和 STUDY_WECHAT_SECRET。STUDY_PUBLIC_ORIGIN 格式为 `https://shop.example.com`，请替换成实际域名，不带路径、端口或末尾斜线。微信小程序的 request 合法域名、发布包和服务端应使用同一个 HTTPS 地址。
4. 首次验证保持交易功能关闭。不要把密钥写入小程序、仓库或命令历史，不要分享展开后的 Compose 配置。网关只接收公开网址。可选的数据库和 COS 配置见[云服务手册](cloud.md)。

## 启动

在仓库根目录执行。沿用原项目名和数据卷。已使用 compose.cloud.yaml 时，在每条命令中同时添加 `-f compose.cloud.yaml`。

```sh
docker compose -f compose.yaml -f compose.https.yaml config --quiet
docker compose -f compose.yaml -f compose.https.yaml up -d --build --wait
docker compose -f compose.yaml -f compose.https.yaml ps
```

启动命令会公开应用并触发证书申请，适用于已有发布授权的目标服务器。工作台仍在服务器本机的 `http://127.0.0.1:3217`。店主可通过受控的本地访问方式管理资料。登录及备份方法见[工作台手册](release.md)。

## 入口与验收

| 入口 | 预期行为 |
| --- | --- |
| 域名根路径、/?pickup | 打开电脑取件页 |
| GET /catalog | 返回允许公开展示的资料 |
| POST /wechat/login | 微信登录 |
| /me/orders 及指定订单的同步和取消接口 | 需买家身份 |
| POST /me/downloads/请求编号/confirm | 买家确认取件 |
| /sessions、状态查询、文件领取和取消 | 使用原浏览器凭据 |
| /login、/logout、/owner 及其他未列出的接口 | 返回 404 |

请用外部浏览器核对证书、HTTP 跳转、下载中心和管理路径拒绝，再用真机确认微信登录、本人订单及扫码取件。Caddy [转发](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)到内部 store 服务时保留 Host 和客户端提供的 Origin，并标记 HTTPS。不要在网关前更改主机名或把客户端来源伪装成服务器本机。

## 本地验证和回退

在已启动 Docker 的测试电脑准备 caddy:2-alpine 和 node:22-bookworm-slim。PowerShell 中执行以下命令。测试只绑定本机随机端口，使用临时 CA 和回显服务，不向真实域名申请证书。

```powershell
$env:STUDY_HTTPS_DOCKER='1'
npm.cmd run test:unit -- https.test.ts
Remove-Item Env:STUDY_HTTPS_DOCKER
```

若入口配置错误，使用相同的 Compose 文件和项目名执行 `docker compose -f compose.yaml -f compose.https.yaml stop gateway` 暂停公网访问。这也会暂停买家查询和取件。仅需暂停销售时应关闭新订单，保留查询和售后。不要删除商店数据卷和证书卷。
