# 可选 PostgreSQL 与腾讯云 COS

工作台仍为单实例、本机访问。默认使用 PGlite 和本机原件。外部数据库与私有镜像可以独立启用。普通启动不会把现有文件批量上传，也不会迁移原有数据库。

## 迁入 PostgreSQL

使用独立的空数据库和新资料目录。连接串由服务端环境变量 STUDY_POSTGRES_URL 提供，格式为 postgresql://用户:密码@主机:端口/库名。远程数据库请按服务商要求配置可信 CA 和 TLS 验证。不要将凭据写入源码、小程序、截图或工单。工作台使用单个长连接和数据库会话锁，不适用事务级连接池。

1. 停止本机工作台，确认当前环境指向原资料库，在原环境执行 `npm run backup -- ../before-pg`。
2. 打开新的终端，注入 STUDY_POSTGRES_URL。运行 `npm run restore -- ../before-pg ../pg-files`。如果只想创建全新商店，可以跳过恢复。
3. 将 STUDY_DATA_DIR 设为新资料目录的绝对路径。运行 `npm run admin`。核对商品版本、订单、退款、下载记录及 ZIP 或 PDF 原件。
4. 保留本机资料目录和 .postgres-id。数据库存业务记录，本机目录仍存原件。两者绑定，缺少绑定标记的非空库不会被接管。数据库连接中断时，先确认数据库可用，再停止并重启工作台。
5. 备份 PostgreSQL 时保留这两个变量，停机后执行 `npm run backup -- ../after-pg`。要迁回本机，在没有 STUDY_POSTGRES_URL 的新终端执行 `npm run restore -- ../after-pg ../local-recovered`，将 STUDY_DATA_DIR 指向这个新目录再启动。不要直接切回过期的旧库。

恢复时会验证原件并在事务中导入。校验或数据约束失败时可修正备份再试。备份必须来自可信来源，妥善保存库外副本。若网络在提交时中断，请先核对目标库与目录，保留原始备份。

## 私有原件镜像

仅在需要云端副本时设置下列四个服务端变量。请使用私有桶，限制账号仅访问相应对象前缀。不要使用公开读写策略。未配置时不连接 COS，配置不全会拒绝启动。

| 变量 | 用途 |
| --- | --- |
| STUDY_COS_BUCKET | 完整桶名，含数字 APPID 后缀 |
| STUDY_COS_REGION | 桶所在地域，例如 ap-guangzhou |
| STUDY_COS_SECRET_ID | 服务端访问密钥 ID |
| STUDY_COS_SECRET_KEY | 服务端访问密钥 |

启用后，新上传或手工恢复的文件经本地校验后，以私有权限写入 originals/ 下按内容摘要命名的对象。云端上传失败会阻止新版本登记，须重新上传。本机仍会保留已校验的文件。已有原件和备份导入的文件不会自动补传。下架和停发不会删除云端副本。

取件或重新展示时，若发现本地原件缺失或损坏，服务端会尝试从 COS 取回并校验摘要。校验失败不会替换本机文件。买家仍走单次授权下载，前端不接收桶凭据。停机备份依赖完整的本机原件，建议先核对原件可读性。

## Docker 运行

在宿主机向进程注入所需环境变量，显式增加 compose.cloud.yaml。使用新的 Compose 项目名以隔离旧数据卷。容器内的 127.0.0.1 指向容器本身，连接地址需要从容器可达。不要公开输出展开后的 Compose 配置。

已有备份时，在首次启动前先执行恢复。以下示例要求 ../before-pg 已存在且 STUDY_POSTGRES_URL 指向空库。空白新店可跳过恢复命令。

```sh
docker compose -p study-pg -f compose.yaml -f compose.cloud.yaml build store
docker compose -p study-pg -f compose.yaml -f compose.cloud.yaml run --rm -v "../before-pg:/backup:ro" store node --import tsx api/src/maintenance.ts restore /backup /data/local
docker compose -p study-pg -f compose.yaml -f compose.cloud.yaml up -d --wait
docker compose -p study-pg -f compose.yaml -f compose.cloud.yaml exec store cat /tmp/store-password
```

后续停止、备份和启动均沿用相同项目名及两个配置文件。备份操作见[运行手册](release.md)。

## 验收范围

使用一次性 PostgreSQL 16 数据库设置 STUDY_TEST_PG 后运行 `npm test`。该测试会创建表并保留样例数据，每次应使用新的空测试库。未设置时跳过该项。COS 测试使用官方 SDK 访问本机 HTTP 测试端点，检查私有权限请求、原件字节与损坏拒绝。真实桶权限、网络、费用及恢复尚未验收。
