# 微信虚拟支付适配器

当前采用单件道具直购和服务端查单。没有开放前端改价、手工标记已付或直接发起退款。适配器只在收到环境配置后可用，商品、平台、主体准入和销售开关仍由上层检查。未核实售卖资格前不要配置现网支付。

## 服务端配置

| 变量 | 用途 |
|---|---|
| STUDY_WECHAT_APP_ID | 微信小程序 AppID，和登录使用同一个应用 |
| STUDY_WECHAT_SECRET | 仅存服务端的应用密钥 |
| STUDY_XPAY_OFFER_ID | 微信虚拟支付后台分配的 OfferID |
| STUDY_XPAY_APP_KEY | 与环境相符的 AppKey |
| STUDY_XPAY_ENV | 显式指定 1 沙箱或 0 现网，勿混用资料库 |
| STUDY_XPAY_PRODUCTS | JSON 对象，键为本店商品 ID，值为微信后台已发布且价格一致的道具 ID |

不设置最后四项时适配器关闭。缺项、无效环境或空道具表会终止启动。密钥只放在服务端受控环境，不要提交到 Git、写入小程序或粘贴到日志。上线需确认主体和商品类目获准，iOS 需另核实 IAP 资格及价格。按[腾讯云开发说明](https://cloudbase.cloud.tencent.com/blog/2026/11/06/virtual-payment-person)，iOS 需要微信 8.0.68 或以上。旧版或无法识别版本时保留已购取件，关闭下单和续付。沙箱不支持 iOS，适配器拒绝 iOS 低于 100 分的订单。详见[腾讯云虚拟支付指南](https://docs.cloudbase.net/integration/wechat-virtual-pay)。

## 订单核实与发货

1. 服务端基于订单快照和本次登录的 session_key 为单件、人民币分价的支付请求签名。下单 ID 使用去掉连字符的本地 UUID，联调时注意与本地带连字符的记录对应。订单保存原价、版本与微信道具 ID，部署更新道具映射时不改旧单。保留旧道具配置与可查记录。小程序必须原样提交服务端返回的 signData 字符串，见[拉起支付](https://developers.weixin.qq.com/miniprogram/dev/api/payment/wx.requestVirtualPayment.html)和[签名规则](https://developers.weixin.qq.com/miniprogram/dev/platform-capabilities/business-capabilities/virtual-payment.html)。
2. 服务器使用[稳定版凭据](https://developers.weixin.qq.com/miniprogram/dev/server/API/mp-access-token/api_getstableaccesstoken)与本账户 OpenID 主动[查单](https://developers.weixin.qq.com/miniprogram/dev/server/API/VirtualPayment/api_query_order)。核对业务单号、环境、平台、金额和交易号。查单协议未保证返回商品 ID、实际单价、数量和 OpenID 这四项，若有返回也会核对。以签名绑定的商品、单价、一件数量及查单所用的原买家为准。
3. 状态 2 和 4 进入幂等发放。仅在状态 2 对应的授权已经落库后[补报发货](https://developers.weixin.qq.com/miniprogram/dev/server/API/VirtualPayment/api_notify_provide_goods)。状态 3 等待后续核实。同端续付要求原订单仍有效、状态 1 且实付为零。状态 6 且实付为零才确认关单。初始化、待付、取消收银台、查无成功结果、超时均不能确认关单。取消操作先查单，确认待付后进入本地关单中，等待平台最终关闭。当前未接入平台主动关单。若签名后客户端未发出请求且平台持续查无此单，系统不会自行换号或解锁，须通过真实渠道核实处理。
4. 既有已付单的状态 5 暂按退款中保留权益，状态 7 将退款中的订单恢复为已支付。若原件尚待核实，重复查询会继续核对原件。未核实付款便查到两者之一，先标为待复核。状态 8 还需剩余可退金额为零才按全额退款处理。部分退款、独立退款单、争议和未知结果需人工核查。适配器不主动申请退款，不接收公网消息推送。系统依赖主动查单更新状态，不能保证离线或平台延迟时即时到账。

## 异常订单核对

- 原件校验失败会暂停该版本的正式已付和退款中订单，撤销尚未使用的授权。恢复内容一致的备份后，重新查单并确认原件可读，再用新二维码取件。发货确认重试之前也要通过原件校验。
- 对已核实交易，状态 8 的剩余金额非零、缺失或类型不正确时，工作台提示复核。请用订单号核对微信账单。保留原有下载权益和复核提醒，不能依据旧付款结果解除复核。明确全退后撤权。若同时存在停发或文件异常，先处理原件问题，再核对退款。

## 验收边界

执行 `npm run test:unit -- xpay.test.ts` 可测试固定样例签名、平台回包校验、状态归类、过期凭据与补报重试。测试使用模拟响应，未对真实账户扣款。上线前仍须在获准的环境核对订单字段、取消后重购、退款同步、补报结果与实际到账。应逐项验证状态 5、7、8 和剩余金额的真实语义。若渠道只返回独立退款单或字段与假设不符，需先调整适配器并复测。

实现参考[腾讯云微信集成说明](https://github.com/TencentCloudBase/skills/blob/main/skills/cloudbase-wechat-integration/references/virtual-payment.md)。
