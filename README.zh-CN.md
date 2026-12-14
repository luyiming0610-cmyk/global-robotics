# Global Robotics | ForgeCPQ 工业品 B2B 业务平台

[//]: # (V2_VISUAL_START)

![Global Robotics V2.0.0](./docs/project-cover.png)

*封面及产品渲染图为设计示意；系统截图来自 V2.0.0 隔离演示环境，采用合成业务数据。*

[//]: # (V2_VISUAL_END)

[English](README.md) | [简体中文](README.zh-CN.md)

**面向工业设备外贸业务的全栈 B2B 平台与规则驱动 CPQ（配置、定价、报价）引擎。**

项目以工业设备出口业务为验证场景，将工程选型、配件配置、询价、独立报价审批、买家确认及销售订单交付连接为完整流程。通过服务端规则校验、精确金额计算与版本记录，减少分散 Excel 报价中容易出现的配置冲突、价格错误和版本混乱。

[系统架构](docs/ARCHITECTURE.md) · [性能报告](docs/BENCHMARKS.md) · [本地演示与部署](docs/DEPLOYMENT.md) · [授权协议](LICENSE)

## 实际界面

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

[浏览完整 V2 截图库（18 张）](./docs/SHOWCASE.md)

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

### 性能基准（P24）

| 场景 | 单并发 P95 | 4 并发 P95 |
| --- | ---: | ---: |
| 产品目录 | 14.3 ms | 50.1 ms |
| 产品检索 | 8.8 ms | 17.7 ms |
| CPQ 定义 | 12.4 ms | 68.6 ms |
| CPQ 公共核价 | 23.6 ms | 43.7 ms |
| 分析服务 | 47.9 ms | 未测量 |

*测试环境：本地 Docker 生产构建，PostgreSQL 17；1,001 款合成产品、1,000 条询价、500 个订单，每个 HTTP 场景 12 次观测。*

### 版本验收（P26–P28，2026-12-14）

- **自动化验证：** **363/363** 项回归测试通过，覆盖 **20** 个测试文件；**115/115** 项专项回归通过；全量 ESLint 与 TypeScript 检查通过。
- **数据库与构建：** **40** 项数据库迁移；Next.js 生产构建 **75/75** 个预渲染生成步骤完成；隔离演示登录与 CPQ 验证通过。
- **前端性能（LCP）：** 六个页面、三种屏幕宽度（390px、768px、1440px），18 次本地浏览器观测为 **120–440 ms**，记录的运行时及资源异常为 **0**。
- **布局稳定性（CLS）：** 产品详情页在 390px/768px 下为 **0.000**，1440px 下为 **0.0068**，本地生产模式 **9/9** 次复测均低于 0.1。

[完整性能报告及测试方法](docs/BENCHMARKS.md)。

## 三条命令运行本地演示（已获授权的源码）

环境：Node.js 26.x LTS（本地演示与 V2 核心检查已验证）、npm、Docker Desktop 或 Docker Engine；可选浏览器验收需要本地 Chrome/Edge。生产 Docker 镜像采用 Node.js 24.x LTS。在源码根目录执行：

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

本项目采用源代码可用（Source-Available）模式，提供可复现的本地演示及[私有化部署指南](docs/DEPLOYMENT.md)。
