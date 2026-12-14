# Global Robotics | ForgeCPQ 工业品 B2B 业务平台

[//]: # (V2_VISUAL_START)

![Global Robotics V2.0.0](./docs/project-cover.png)

*封面为界面设计示意图，并非实拍系统截图；下方为隔离演示环境真实运行截图。业务数据均为合成数据，产品渲染图为概念素材。*

[//]: # (V2_VISUAL_END)

[English](README.md) | [简体中文](README.zh-CN.md)

**面向工业设备外贸业务的全栈 B2B 平台与规则驱动 CPQ（配置、定价、报价）引擎。**

项目以工业设备出口业务为验证场景，将工程选型、配件配置、询价、独立报价审批、买家确认及销售订单交付连接为完整流程。通过服务端规则校验、精确金额计算与版本记录，减少分散 Excel 报价中容易出现的配置冲突、价格错误和版本混乱。

[系统架构](docs/ARCHITECTURE.md) · [性能报告](docs/BENCHMARKS.md) · [本地演示与部署](docs/DEPLOYMENT.md) · [授权协议](LICENSE)

## 实际界面

以下截图来自隔离的合成演示环境，不代表真实客户、厂家认证或已上线的公网商城。

| 工业品官网 | 产品目录 |
| --- | --- |
| ![首页](./docs/showcase/01-homepage.png) | ![五款演示产品](./docs/showcase/02-product-catalog.png) |
| **规则配置及报价** | **运营管理后台** |
| ![CPQ 配置和参考价](./docs/showcase/14-cpq.png) | ![运营工作台](./docs/showcase/05-dashboard.png) |

## 核心能力

- **工业品选型：** 技术规格检索、分类筛选、产品对比、规则选型及询价清单。
- **CPQ 引擎：** 必选组、依赖与互斥规则、数量限制、阶梯价及客户协议价；基于精确分值的金额计算，明确币种、运费及税费规则。公共参考价不是正式报价。
- **商业数据一致性：** 报价版本和 SHA-256 定价快照指纹、独立申请/审核权限、可审计人工核价、可撤回及过期的买家链接、PDF 报价。
- **业务运营：** 幂等多行 RFQ、客户范围权限、线索跟进、销售订单、业务分析、预测及同意授权后的营销归因。
- **工程可靠性：** PostgreSQL 租约与 fencing token 调度、有限重试、事务消息队列、备份恢复及权限隔离审计。
- **工业级界面：** 响应式官网和管理工作台，英文优先、简体中文界面切换；数据库产品描述可能保留原始语言。

## 系统架构

```mermaid
flowchart LR
  Buyer[海外买家] --> Web[Next.js App Router]
  Staff[授权工作人员] --> Web
  Web --> Auth[身份认证与权限]
  Web --> CPQ[CPQ 规则与定价]
  Web --> RFQ[询价与 CRM]
  RFQ --> Quote[报价版本与审批]
  CPQ --> Quote
  Quote --> Order[买家确认与订单]
  Auth --> DB[(PostgreSQL / Prisma)]
  CPQ --> DB
  RFQ --> DB
  Quote --> DB
  Order --> DB
  Worker[租约调度与消息队列] <--> DB
  BI[分析与报表] --> DB
```

```mermaid
flowchart LR
  A[产品选型] --> B[配置校验]
  B --> C[提交 RFQ]
  C --> D[核价与冻结版本]
  D --> E[独立审批]
  E --> F[买家 PDF 与确认]
  F --> G[销售订单及交付]
  E -->|需要修改| D
```

**技术栈：** Next.js App Router、React、TypeScript、Tailwind CSS、Radix UI、PostgreSQL 17、Prisma、Better Auth、Docker、Node.js 测试运行器及 Chromium 集成验收。详见[系统架构](docs/ARCHITECTURE.md)。

## 已验证工程指标

P24 本地生产 Docker 性能基线（1,001 款合成产品、1,000 条询价、500 个订单，每个 HTTP 场景12次观测）：

| 场景 | 单并发 P95 | 4 并发 P95 |
| --- | ---: | ---: |
| 产品目录 | 14.3 ms | 50.1 ms |
| 产品检索 | 8.8 ms | 17.7 ms |
| CPQ 定义 | 12.4 ms | 68.6 ms |
| CPQ 公共核价 | 23.6 ms | 43.7 ms |
| 分析服务 | 47.9 ms | 未测量 |

2026-12-14 P26–P28 本地工程候选版本：**20个文件、363/363项回归测试通过**；全量 ESLint、TypeScript 检查通过；**40项数据库迁移**；生产构建成功（75/75预渲染生成步骤）；独立演示账号登录及 CPQ 验证通过。六个页面、三种宽度共18组本地浏览器观测，LCP 为120–440 ms，未记录运行时或资源异常。最终专项回归115/115通过。产品详情页三种宽度各三次生产模式复测，390/768px 的 CLS 为0，1440px 为0.006765，9/9低于0.1，详见[性能报告](docs/BENCHMARKS.md)。

上述为受控本地实验室数据，不代表公网用户性能、真实客户流量、服务可用性承诺或 GitHub CI 已通过。安全检查和所有者授权确认独立于工程候选验收。

## 三条命令运行本地演示（已获授权的源码）

环境：Node.js 26.x、npm、Docker Desktop 或 Docker Engine；可选浏览器验收需要本地 Chrome/Edge。在源码根目录执行：

```sh
npm ci
docker pull postgres:17-bookworm
node --require tsx/cjs scripts/demo-local.mjs
```

访问 `http://127.0.0.1:3010/products`，后台入口 `/admin/login`。启动器创建本次运行专属 PostgreSQL 实例，应用迁移并导入五款合成产品与临时申请/审核账号。凭据只在本地终端显示，Ctrl+C 停止并清理所属资源，不读写原业务数据库，也不发送外部邮件。不要公开临时凭据。不需要 Redis。

## 项目目录

```text
app/             官网、后台和 API 路由
components/      UI、多语言、产品和管理组件
lib/             业务规则、权限、定价及调度
prisma/          数据库模型、迁移和隔离演示种子
scripts/         演示、验证与发布检查
tests/          单元、集成及浏览器回归测试
docs/           架构、性能及部署文档
public/demo-assets/  合成产品素材及演示截图
.github/workflows/   CI 配置
```

## 商业授权与私有化部署

项目原创源码采用[商业评估许可证](LICENSE)。按协议允许个人非商业评估、学习及面试审查；商业部署、转售和托管服务需要另行书面授权。第三方依赖仍遵循各自许可证。商业授权联系：`lu1mingming@163.com`。

本地候选版本尚未作为公网服务上线。不宣称存在在线演示链接、演示视频、真实客户成果、认证或远端 CI 绿标。版权所有者已批准公开完整项目源码与部署文档。本项目为源代码可用（Source-Available）项目，而非 OSI 认可的开源软件；商业使用仍需另行取得书面授权。

## V2 核心交易链路

| CPQ 配置与定价 | 已审批报价 |
| --- | --- |
| ![CPQ 配置与定价](./docs/showcase/14-cpq.png) | ![已审批报价](./docs/showcase/17-approved-quotation.png) |

| 客户报价 | 已交付订单 |
| --- | --- |
| ![客户报价](./docs/showcase/09-customer-quotation.png) | ![已交付订单](./docs/showcase/18-order-delivered.png) |

| 业务分析 | 任务调度 |
| --- | --- |
| ![业务分析](./docs/showcase/11-analytics.png) | ![任务调度](./docs/showcase/15-scheduler.png) |

[全部 18 张真实运行截图](./docs/SHOWCASE.md)
