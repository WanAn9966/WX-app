---
name: "程序员藏宝阁"
description: "让买家快速核对依赖、版本和使用许可，让店主准确管理每一份原件。"
colors:
  primary: "#2456e6"
  paper: "#ffffff"
  canvas: "#f4f7fc"
  web-ink: "#141e34"
  mini-ink: "#14213a"
  web-muted: "#52637f"
  mini-muted: "#52637f"
  mini-copy: "#475a76"
  price: "#1e4dd1"
  web-tint: "#edf2ff"
  mini-tint: "#ecf2ff"
  danger: "#be3333"
  danger-tint: "#fff1f1"
  error: "#b12727"
  digits: "#1747ce"
typography:
  web-body:
    fontFamily: 'Inter, "Microsoft YaHei UI", "PingFang SC", sans-serif'
    fontSize: "14px"
    lineHeight: 1.55
  web-heading:
    fontSize: "28px"
    fontWeight: 700
    letterSpacing: "-0.65px"
  mini-body:
    fontSize: "15px"
    lineHeight: 1.6
  mini-title:
    fontSize: "16px"
    fontWeight: 650
  mini-price:
    fontSize: "18px"
    fontWeight: 700
  code:
    fontFamily: "monospace"
    fontSize: "24px"
    fontWeight: 700
    letterSpacing: "5px"
rounded:
  field: "10px"
  cover: "12px"
  search: "14px"
  panel: "16px"
  card: "18px"
spacing:
  icon: "8px"
  compact: "12px"
  pair: "16px"
  section: "24px"
  gutter: "32px"
components:
  web-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    rounded: "{rounded.field}"
    padding: "0 16px"
  web-secondary:
    backgroundColor: "{colors.web-tint}"
    textColor: "{colors.primary}"
    rounded: "{rounded.field}"
    padding: "0 16px"
  web-danger:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
    rounded: "{rounded.field}"
    padding: "0 16px"
  web-plain:
    textColor: "{colors.web-muted}"
    padding: "0 10px"
  web-input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.web-ink}"
    rounded: "{rounded.field}"
    padding: "10px 12px"
  mini-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    rounded: "{rounded.cover}"
    padding: "0 12px"
  mini-secondary:
    backgroundColor: "{colors.mini-tint}"
    textColor: "{colors.primary}"
    rounded: "{rounded.cover}"
    padding: "0 12px"
  mini-tab:
    textColor: "{colors.mini-muted}"
  mini-price:
    textColor: "{colors.price}"
    typography: "{typography.mini-price}"
  mini-row:
    textColor: "{colors.mini-ink}"
    padding: "15px 0"
  mini-panel:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.mini-copy}"
    rounded: "{rounded.panel}"
    padding: "17px"
  pickup-code:
    typography: "{typography.code}"
    textColor: "{colors.digits}"
---

# Design System: 程序员藏宝阁

## Overview

**Creative North Star: "开发者工作台"**

买家像检查一个准备引入的项目那样浏览资料。先扫标题、技术标签、格式和版本，再核对依赖、内容样例和使用许可。界面的紧凑感来自字段位置稳定、信息可以逐行比较。长文件名、许可限制和操作目标要读得完整。

店主在电脑上连续编辑多个版本，买家在两台设备间完成取件。前者需要并排看表单与预览，后者需要在同一个视线范围内找到二维码、四位码和剩余时间。操作蓝指向下一步，墨蓝承载判断所需的事实。

**Key Characteristics:**

- 白底、墨蓝正文，操作蓝突出当前可执行的动作。
- 微信端按行比较，网页用浅边框和轻阴影区分工作区。
- 文件、版本和许可有固定位置，危险动作说清影响对象。

**使用范围**　业务规则见 [PRODUCT.md](PRODUCT.md)。本规范提取自[正式小程序](release-mini/app.wxss)、[网页全局样式](web/src/style.css)与各页面的局部样式。文首数值记录现有实现。验收目标用于回归检查，仍须逐端验证。内部演示目录 `mini/` 不作为正式版视觉依据。

## Colors

### Primary

操作蓝用于主要按钮、文字操作和选中项。微信端用 `mini-tint` 衬托次操作，网页使用 `web-tint`。小程序价格用更深的 `price`，校验码用 `digits`。用户应能通过按钮形状、操作动词或选中线区分价格和可点击元素。

### Neutral

微信页面为纸白底，墨蓝取 `mini-ink`，样例正文取 `mini-copy`。网页的浅灰蓝底上放白色工作区，墨蓝取 `web-ink`。网页的 `--blue`、`--line`、`--muted` 分别对应 `primary`、分隔线色（`#e1e7f1`）、`web-muted`。两端的小色差保留在各自样式中。

### States

- 「停发此版本」用浅红底和红字，旁边列出买家可见的原因。普通下架使用次按钮。订单状态必须有完整文字，复核与停发不可只靠相同的红色区分。
- 正式小程序封面保留现有蓝系渐变，项目、题库、其他资料分别配代码、书本、数据库图标。格式明写 ZIP 或 PDF。网页的橙色 PDF 图标只标识格式。
- **验收目标**　按 [WCAG 普通文字对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)检查。两端辅助文字使用 `#52637f`，在白底约 6.09∶1，在浅灰蓝底约 5.67∶1。微信样例面板使用更深的 `mini-copy`。新组合按实际背景重新测量，普通文字至少 4.5∶1。

## Typography

网页优先使用 Inter，中文依次回退到 Microsoft YaHei UI、PingFang SC 和系统无衬线字体。微信原生组件沿用系统字体。等宽字只用于明确需要逐位核对的内容。

| 场景 | 已实现的层级 | 使用方式 |
|---|---|---|
| 微信商店 | 页面标题 39rpx / 700 / 1.5，商品名 16px / 650，价格 18px / 700 | 标题和价格各占稳定位置，技术标签与版本放在辅助行 |
| 微信详情 | 正文 15px / 1.6，说明与样例行高 1.85，辅助信息 13px | 样例保留换行和缩进，文件名、版本、使用环境和许可分项显示 |
| 网页工作台 | 主标题 28px，分区标题 18px，正文 14px / 1.55，辅助信息 13px | 列表让标题先被读到，展开后完整显示文件与订单信息 |
| 电脑取件 | 标题 23px，四位码 24px / 700，字距 5px | 四位码逐位显示，保留开头的零。校验码与秒数分行 |

金额以「¥」加两位小数表示。商品版本与购买版本不同时，下载操作明确带上已购版本。英文依赖、订单号和扩展名不得被自动改写。可复制的长内容允许换行。

## Layout

### 微信小程序

[商店](release-mini/pages/store/index.wxml)左右留 32rpx，顶部 16px、底部 24px。搜索框、分类标签、资料行沿同一边对齐。底部原生导航只在「商店」和「已购」之间切换。详情、订单和确认页从任务入口进入。

[详情](release-mini/pages/detail/index.wxml)底部操作区横向留 30rpx，底部增加系统安全区，正文独立滚动。底部操作区最高 48vh，超出后可独立滚动。允许错误文案和操作换行。验收时放大系统字体，滚到底部仍须看清售后联系方式。

### 网页与断点

| 宽度 | 当前布局 |
|---|---|
| 大于 850px | 工作区最大 1150px，左右各 32px。编辑区与 338px 预览栏间隔 24px，预览栏距顶部 12px 吸附 |
| 不超过 850px | 两栏改为单栏，预览进入文档流。工具区纵排，搜索框满宽，左右各 18px |
| 不超过 760px | [订单管理](web/src/Orders.vue)的授权、支付、原件下载三列依次堆叠，长单号独占一行 |
| 不超过 650px | 外侧留 12px，主标题降至 22px，输入字号升至 16px。商品列表隐藏表头，商品名跨整行，成对字段改为单列 |

各断点叠加生效。登录卡最宽 416px，取件卡最宽 460px。不要让取件流程继承店主的双栏表单。

## Elevation & Depth

小程序的列表靠 1px 分隔线（`#ebeff5`）区分相邻文件，浅灰蓝面板承载样例或单笔订单。网页用边框明确分组。阴影减弱或被高对比度模式移除时，信息顺序仍须清楚。

| 网页层次 | 现有阴影 | 边界 |
|---|---|---|
| 工作区 | `0 5px 18px #192b4905` | 表单、预览、登录、取件各自成区，内部按行分隔 |
| 主要按钮 | `0 3px 6px #164fc41c` | 只给主操作，次按钮和文本链接保持平面 |
| 底部状态通知 | `0 6px 24px #13244425` | 固定于底部 24px，宽度上限 92vw，保留关闭操作 |

## Shapes

网页输入框和按钮圆角 10px，微信按钮和封面 12px，搜索框与上传框 14px，微信样例面板 16px，网页工作卡 18px。整行资料按钮使用直边，让分隔线连续。微信小图标通常为 20px，网页为 18px。沿用 [Lucide 资源及许可](release-mini/NOTICE)，图标与文字成对出现，纯图标操作须有可访问名称。

## Components

### 搜索、分类和资料行

**相同字段出现在相同位置。** 微信搜索框最小高度 46px，内侧各 12px。四个分类共用一行，选中项同时使用操作蓝和 3px 底线。「清空」与「清除筛选」目前都重置关键词并回到「全部」。检索无匹配时保留返回全部资料的办法，请求失败时提供重试。

资料行整行可点，上下各留 15px。封面宽 150rpx，最小高度 174rpx，距文字 25rpx。标题、技术标签、价格与版本按同一顺序呈现。微信端在资料行分别展示环境和许可。超过 36 个字符的说明保留节选和省略号，详情显示全文。店主列表将这两项归入「环境与许可」列，窄屏时折到文件名下方。不要为做出对比效果，从标签臆测依赖版本或默认允许商用。

### 操作按钮和表单

**按钮写明对哪个对象做什么。** 微信主要和次要操作最小高度 48px，其他按钮最小 44 × 44px。网页按钮最小高度 44px，登录主按钮为 48px。原生禁用态阻止重复提交，微信和网页分别使用 0.65、0.62 的不透明度。等待时保留动作位置并解释正在处理的内容。

网页输入框保留可见标签和 1px 边框（`#788ba6`）。只读字段使用浅底。文件上传区使用虚线边框，选择文件后仍能核对文件名和大小。网页键盘焦点用 3px 操作蓝外框，通常偏移 2px。容易被裁切的行和筛选按钮采用内描边，深色通知内用白色内描边。操作蓝对白底约 5.92∶1，目标为[至少 3∶1](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)。小程序确认页输入框高度 48px，四位码输入失败时应能读到原因并重新操作。

### 详情、订单和异常

**同一笔订单给出一个明确的下一步。** 详情页先展示能否使用这份资料的事实，公开样例保留原始换行。购买区始终提醒电脑取件条件。已购页看可下载内容，全部订单页查每笔交易。

| 业务信号 | 界面应给出的反馈 | 避免的误导 |
|---|---|---|
| 当前版本和设备可购买 | 「购买 ¥金额」，操作中改为「正在核对订单」 | 不因拿到价格就显示可支付 |
| 支付返回，状态未明 | 「请勿重复支付」，保留「查看订单」「核对状态」 | 不把用户取消收银台写成已关单 |
| 老订单可读，新版已上架 | 「下载已购 v版本」，确认页再次显示已购原件名 | 不用新版文件名覆盖旧单 |
| 当前终端不可购买 | 显示未开放原因或设备提示，保留已购入口 | 不把禁售等同于无法领取 |
| 停发、原件待核实或退款异常 | 说明原因，保留订单号、复制操作和售后渠道 | 不把异常挤进一条会消失的通知 |

### 店主编辑与电脑取件

**高风险操作和普通操作分开。** [店主编辑页](web/src/Products.vue)在预览旁展示版本及原件状态。环境和使用许可常驻预览。待上传文件显示名称和大小，恢复备份时预览保留原件名。草稿、本机展示与小程序发布使用不同动词。停发必须给出买家可见原因。并发编辑出现冲突时，先重新打开版本再提交，不能用过期的说明展示新文件。

**取件页的主角随阶段变化。** [等待阶段](web/src/Download.vue)把显示宽度 202px 的二维码、校验码和倒计时放在同一区域。手机端明确写「允许下载一次」。授权后用文件名、大小和下载按钮替换二维码。传输中隐藏重复入口。浏览器接管后，提示去下载记录核对。取消期间隐藏操作，服务端确认后才显示已取消。过期、取消和断线应告诉买家是否需要重新扫码，公网错误不能要求买家查看服务器终端。

### 动效与无障碍

- 微信进入从下方 5px 淡入，耗时 200ms。筛选结果立即更新，分类底线用 160ms 缩放和淡入提示切换。网页工作区从下方 6px 淡入 200ms，状态切换移动 5px，耗时 150ms。
- 网页按钮悬停放大至 1.018，按下缩至 0.97，反馈 140ms。微信按下缩至 0.97，反馈 150ms。网页资料行悬停时轻微缩至 0.996，避免与普通按钮一样放大。悬停只提供反馈，不得成为触发操作的唯一方式。
- **验收目标**　出现、切换、退出只动画化 `transform` 和 `opacity`。组件不超过 400ms，微反馈不超过 200ms。禁止尺寸和位置属性动画、大范围模糊，静态元素不挂 `will-change`。尊重 `prefers-reduced-motion`，关闭动效后也能完成筛选、支付核对和扫码，不依赖动画结束事件解锁按钮。
- **键盘回归**　通知按钮的可访问名称是「关闭通知」。用回车关闭后，焦点应回到店主口令框、原操作控件或当前页标题。开启减少动态效果时，确认列表筛选不会等待定时器。

## Do's and Don'ts

### Do:

- **Do** 用一个长项目名和一个长 PDF 文件名检查 360px 宽度。标题可以换行，价格、版本、文件格式和下一步仍能读到。
- **Do** 在 650px、760px、850px 的两侧检查表单、订单及工具区。桌面点击目标至少 24 × 24px，移动端至少 44 × 44px，移动输入字号至少 16px。
- **Do** 分别检查未上架、检索无结果、请求失败、核对中、已购旧版、停发和授权过期。错误后必须有下一步。
- **Do** 修改后运行 `npm test` 和 `npm run test:browser`。微信端另用真机核对大字、安全区、扫码和返回订单的路径。

### Don't:

- **Don't** 用营销横幅、虚构销量、嵌套卡片或表情符号挤掉版本、环境和许可信息。
- **Don't** 仅用红蓝颜色、禁用按钮、悬停或短暂提示表达购买和授权状态。
- **Don't** 用示例价格、模拟订单或本机授权流程证明真实交易已经开通。
- **Don't** 把「已授权一次」写成「下载完成」，也不要把原件地址写进样例或二维码。
