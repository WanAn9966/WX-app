# 知栈工作台运行与恢复

适用于单机单实例。默认只允许本机访问，真实交易关闭。发布环境请同时阅读[验收与回退](acceptance.md)。镜像不包含小程序、测试账号、演示启动脚本或本地资料库。不要将 3217 端口映射到公网。

## Docker 启动

在项目根目录使用 Linux 容器和 Docker Compose。先关闭正在运行的本机工作台。

```sh
docker compose up -d --build --wait
docker compose exec store cat /tmp/store-password
```

打开 [本机工作台](http://127.0.0.1:3217)，首次使用终端显示的店主口令登录。同一浏览器最多保持登录 30 天，重启容器后可以继续使用。主动退出、到期或在另一浏览器登录后需要重新验证。口令保存在命名卷的 `/data/local/.owner-password`，容器内可通过 `/tmp/store-password` 查看，服务日志不输出口令。业务备份排除登录会话和口令。停止使用 `docker compose stop`。保留数据卷，勿使用带 -v 的 down 命令。

## Docker 备份

先等传输结束。每次使用新的目录名，以下示例使用 copy-01。先确认宿主机的目标路径不存在，并在仓库外保管副本。

```sh
docker compose stop
docker compose run --rm store node --import tsx api/src/maintenance.ts backup /data/copy-01
docker compose cp store:/data/copy-01 ../study-copy-01
docker compose up -d --wait
```

同卷副本无法防止磁盘损坏。将导出的目录另存到受访问控制的加密存储。备份包含订单、买家标识、事件和原件，未内置加密。仅使用来自可信来源的备份，校验值用于发现意外损坏。

## Docker 恢复到新卷

使用未使用过的项目名和空卷。以下命令从上一节的宿主机副本恢复。先停止原工作台，防止端口冲突。恢复命令成功后再启动新实例。

```sh
docker compose stop
docker compose -p study-recovery01 create --build store
docker compose -p study-recovery01 run --rm -v "../study-copy-01:/backup:ro" store node --import tsx api/src/maintenance.ts restore /backup /data/local
docker compose -p study-recovery01 up -d --wait
docker compose -p study-recovery01 exec store cat /tmp/store-password
```

核对商品版本、订单数量、退款状态和下载记录，下载一份原件比对。恢复不会沿用旧登录口令、二维码和浏览器授权。验收前不要录入新数据。需要回退时，先停止恢复实例，再启动原实例。

```sh
docker compose -p study-recovery01 stop
docker compose up -d --wait
```

## 直接使用 Node.js

停止工作台后，在仓库根目录运行。备份和恢复目标都必须是尚不存在的新目录。

```sh
npm run backup -- ../study-copy-02
npm run restore -- ../study-copy-02 ../study-recovered-02
```

原资料库默认位于用户主目录的 .study-store/local。可在当前 PowerShell 窗口切换到恢复库。

```powershell
$env:STUDY_DATA_DIR = (Resolve-Path ../study-recovered-02).Path
npm run admin
```

停止后执行 `Remove-Item Env:STUDY_DATA_DIR`，下一次启动会使用默认资料库。

## 异常停机

工作台和维护命令通过资料库根目录的 .in-use 空目录互斥。若意外断电留下锁，先确认所有指向该库的服务和维护进程均已退出，再复制整个库留存。仅在确认是遗留锁时手动移除该空目录。Docker 默认库可用 `docker compose run --rm store rmdir /data/local/.in-use`。若目录非空、恢复途中被强制停止或无法确认是否有进程占用，请保留现场，使用新目录从可信备份恢复。

## 发布范围

独立样例库用于验证单实例启动、重启持久化、备份恢复、订单隔离和电脑取件。公开服务也只支持单实例。备份格式 2 保留小程序与渠道环境绑定，可导入旧格式 1。恢复旧备份后先在隔离环境核对历史订单，未绑定的演示订单不能转作微信订单。
