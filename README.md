# aesthetic-promotion

> 用 Pinterest + 本地图片 + 飞书多维表格，搭建一个会持续生长的审美库，并把灵感直接转成可执行 prompt。💫

一个面向 Claude Code 的独立中文 skill，用来把 Pinterest 画板、本地收藏图片、飞书多维表格、灵感索引与提示词生成串成一条完整工作流。✨

它的目标不是“单次分析几张图片”，而是帮助设计师、产品经理、品牌团队、内容团队建立一个可持续更新、可检索、可复用的审美库 / 灵感库，并进一步把灵感沉淀为可执行的设计提示词。🎨

## 快速亮点 💖

| 模块 | 亮点 |
| --- | --- |
| 📥 双来源导入 | 同时支持 Pinterest 画板和本地文件夹，适合把线上灵感和本地收藏统一入库 |
| 🧠 自动提炼 | 自动拆解配色、材质、组件、设计思想、适用场景与可借鉴点 |
| 🗂️ 轻量索引 | 自动创建 / 增量更新 `inspiration-index.md`，方便快速检索 |
| ✍️ Prompt 生成 | 基于 brief 或显式参考图，输出 `推荐版 / 增强版 / 强约束版` |
| 🔐 私有配置分离 | 模型 key、飞书配置保存在用户本机私有位置，不混入 skill 包 |
| 📦 可独立分享 | `aesthetic-promotion/` 文件夹可单独分享，结构完整、职责清晰 |

---

## 一、技能定位 🌟

`aesthetic-promotion` 是一个“审美提升计划”技能，核心定位是：

- 把分散在 Pinterest 画板和本地文件夹中的灵感图，沉淀到统一的飞书灵感库
- 通过模型自动提炼图片中的视觉亮点、配色逻辑、材质感、组件线索与设计思想
- 自动生成 `inspiration-index.md` 作为轻量索引
- 在用户给出设计需求时，从灵感库中检索参考，并输出结构化设计提示词

它适合解决的问题包括：

- 我想把 Pinterest 灵感板做成自己的审美库
- 我想把本地收藏夹里的参考图同步到飞书
- 我想持续增量更新灵感库，而不是每次都重新整理
- 我想根据某个设计 brief，自动从灵感库中找参考并出 prompt
- 我想把灵感库分享给团队，但不想把私人配置和密钥打包出去

---

## 二、核心流程 🧭

这个技能的主流程分为 6 个阶段：

1. **进入技能并识别意图**
   - 创建审美库
   - 同步新增图片
   - 检索审美库，生成提示词
   - 其他需求（索引修复、字段检查、排障等）

2. **确认图片来源**
   - Pinterest 指定画板
   - 本地指定文件夹

3. **检查前置条件**
   - Node.js
   - `lark-cli`
   - 飞书登录状态
   - 模型配置
   - 飞书 Base / Table 是否已可用

4. **导入与分析**
   - 采集图片基础信息
   - 调用模型做图片要素提炼
   - 将基础字段与分析字段写回飞书多维表格

5. **同步索引**
   - 创建或增量更新 `inspiration-index.md`
   - 作为后续轻量检索的快捷入口

6. **检索与生成提示词**
   - 根据 brief 检索灵感库
   - 或根据显式引用（`sourceId` / `pinId` / `pinUrl`）定位参考
   - 输出三版中文提示词：`推荐版` / `增强版` / `强约束版`

---

## 三、简易流程图 🗺️

```text
用户进入技能 → 意图识别（4 选 1） → 选择来源（Pinterest / 本地文件夹）
            → 检查前置条件（Node / lark-cli / 飞书登录 / 模型配置 / Base / Table）
            → 导入图片 + 模型提炼 → 写回飞书多维表格 → 更新 inspiration-index.md
            → 根据设计需求检索灵感库 → 输出 推荐版 / 增强版 / 强约束版
```

---

## 四、技能的 4 个入口意图 🚪

如果用户没有明确说要做什么，技能会先要求从以下 4 类中选择：

1. **创建审美库**
2. **同步新增图片**
3. **检索审美库，生成提示词**
4. **其他需求**

### 1）创建审美库
适合第一次搭建灵感库时使用。

典型动作：
- 选择 Pinterest 画板或本地文件夹作为来源
- 检查运行条件
- 创建或连接飞书多维表格
- 导入图片并完成分析
- 初始化索引

### 2）同步新增图片
适合审美库已经存在，只需要持续补充新图时使用。

典型动作：
- 从同一个 Pinterest 画板继续同步新增内容
- 从本地文件夹继续同步新图
- 跳过已存在记录
- 自动更新索引

### 3）检索审美库，生成提示词
适合已经有灵感库，要基于灵感库反向生成设计 prompt 时使用。

支持两种模式：
- **brief_only**：只提供设计需求，由系统自动检索参考
- **explicit_references**：显式指定参考图

### 4）其他需求
适合做维护和排障。

包括但不限于：
- 重建 `inspiration-index.md`
- 检查或补齐飞书字段
- 排查同步失败
- 检查是否缺失记录
- 调整 prompt 生成逻辑
- 排查隐私与分享安全问题

---

## 五、技术架构 🏗️

这个 skill 采用“文档层 + 脚本层 + 运行时层 + 模板层”的分层结构。

### 1）`SKILL.md`
作用：
- skill 的入口文件
- 负责意图路由、规则约束、引用 references、调用 scripts

### 2）`references/`
作用：
- 给 skill 自己看的说明文档
- 用于解释流程、配置、隐私边界与路由逻辑

主要包括：
- `workflow-overview.md`
- `intent-routing.md`
- `setup-and-config.md`
- `privacy-and-sharing.md`

### 3）`scripts/`
作用：
- 稳定执行入口
- 让 `SKILL.md` 不需要拼接复杂命令

主要脚本：
- `check-prereqs.sh`：检查依赖与配置
- `run-bootstrap.sh`：创建/连接飞书表并补齐字段
- `run-pinterest-flow.sh`：跑 Pinterest 导入
- `run-local-flow.sh`：跑本地文件夹导入
- `run-index-rebuild.sh`：单独重建索引
- `run-prompt-flow.sh`：跑灵感检索与 prompt 生成

### 4）`lib/`
作用：
- skill 的真正运行时代码
- 封装了配置管理、飞书适配、Pinterest 抓取、图片分析、索引、提示词生成等能力

关键模块包括：
- `skill-config.js`：统一处理本地私有配置、环境变量、workspace、index 路径
- `model-client.js`：模型配置加载、请求与返回 JSON 解析
- `image-analysis.js`：图片分析 prompt 与飞书字段映射
- `feishu-base.js`：飞书多维表格的读写与附件上传
- `bootstrap.js`：Base / Table / 字段初始化与补齐
- `pinterest-flow.js`：Pinterest 同步链路
- `local-folder-flow.js`：本地文件夹同步链路
- `inspiration-index.js`：索引读写与检索
- `prompt-flow.js`：提示词生成主流程
- `inspiration-context.js` / `inspiration-prompts.js`：上下文和 prompt 组装

### 5）`templates/`
作用：
- 只提供安全模板
- 供用户复制后在本机填写
- 不应包含真实 token、key、路径、board URL

### 6）`evals/`
作用：
- 沉淀 skill 的行为样例
- 当前是设计阶段，不默认自动执行

---

## 六、图片提炼能力说明 🔍

这个技能不是简单地“识别图片内容”，而是把图片当成设计参考进行结构化拆解。

提炼内容包括：
- 一句话摘要
- 主色 / 辅助色
- 色彩关键词
- 材质标签
- 组件标签
- 设计思想标签
- 适用场景
- 可借鉴点

同时还会生成更深一层的分析信息，例如：
- 视觉定位
- 创意方向
- 配色逻辑
- 材质与光感
- 组件线索
- 动效叙事
- 品牌适配
- 可复用设计点
- 风险提示

这些结果会被压缩成适合写入飞书字段的结构化输出。

---

## 七、提示词生成能力说明 ✍️

当用户给出设计需求后，技能可以基于灵感库自动生成三版中文 prompt：

- **推荐版**：适合直接使用，平衡约束与发挥空间
- **增强版**：强调风格特征、设计细节和可执行性
- **强约束版**：强调布局、组件、色彩、材质与叙事约束，适合希望稳定复现风格时使用

这套能力支持：
- **只给 brief**：先从索引召回参考，再进一步命中飞书记录
- **明确指定参考图**：通过 `sourceId` / `pinId` / `pinUrl` 直接定位记录

---

## 八、需要用户提供的内容 📦

为了让技能正常运行，用户通常需要准备以下内容：

### 基础运行条件
- 已安装 Node.js
- 已安装 `lark-cli`
- 已完成飞书 CLI 登录

### 飞书侧信息
- 一个可用的飞书 Base
- 一张可用的飞书 Table
- 或者允许技能帮你创建 / 连接它们

### 模型配置
你需要提供：
- 模型接口地址（endpoint）
- 模型 key
- 模型名称

### 数据来源
二选一或两者都可：
- Pinterest 画板 URL
- 本地图片文件夹路径

### 生成提示词时的输入
- 设计 brief
- 或显式参考图信息（`sourceId` / `pinId` / `pinUrl`）

---

## 九、配置与隐私边界 🔐

这是一个**可分享的 skill 包**，但运行时默认会读取**用户本机私有配置**。

推荐的私有配置位置：
- `~/.claude/aesthetic-promotion.local.json`
- `~/.claude/aesthetic-promotion.model.json`

请注意：
- 这两个文件**不属于 skill 包本体**
- 分享 `aesthetic-promotion/` 文件夹时，不应把这两个文件一起打包
- `templates/` 目录中只应保留示例模板，不应保留真实值

不应分享的内容包括：
- 真实 API key
- 真实模型 endpoint
- 真实 Pinterest board URL
- 真实本地文件夹路径
- 真实飞书 Base token / Table ID

---

## 十、推荐使用方式 💡

### 场景 1：第一次建立审美库
建议顺序：
1. 跑 `check-prereqs.sh`
2. 跑 `run-bootstrap.sh`
3. 跑 Pinterest 或本地导入
4. 确认索引生成
5. 再进入 prompt 生成

### 场景 2：持续补充灵感图
建议顺序：
1. 直接跑 Pinterest / 本地同步
2. 自动跳过重复记录
3. 自动刷新索引

### 场景 3：直接出 prompt
建议顺序：
1. 提供设计 brief
2. 让技能自动检索灵感库
3. 输出三版 prompt

---

## 十一、文件结构概览 🗂️

```text
aesthetic-promotion/
├── SKILL.md
├── README.md
├── evals/
│   └── evals.json
├── lib/
│   ├── bootstrap.js
│   ├── feishu-base.js
│   ├── image-analysis.js
│   ├── inspiration-context.js
│   ├── inspiration-index.js
│   ├── inspiration-prompts.js
│   ├── local-folder-flow.js
│   ├── model-client.js
│   ├── pinterest-flow.js
│   ├── prompt-flow.js
│   ├── rebuild-index.js
│   └── skill-config.js
├── references/
│   ├── intent-routing.md
│   ├── privacy-and-sharing.md
│   ├── setup-and-config.md
│   └── workflow-overview.md
├── scripts/
│   ├── check-prereqs.sh
│   ├── run-bootstrap.sh
│   ├── run-index-rebuild.sh
│   ├── run-local-flow.sh
│   ├── run-pinterest-flow.sh
│   └── run-prompt-flow.sh
└── templates/
    ├── aesthetic-promotion.config.example.json
    ├── inspiration-index.example.md
    └── model.config.example.json
```

---

## 十二、适用人群 👥

这个技能尤其适合：

- 设计师
- 产品经理
- 品牌设计 / 市场团队
- 内容创作者
- 需要长期积累参考图并反向产出设计语言的人

---

## 十三、排障建议 🛠️

如果运行失败，优先检查：

1. `lark-cli auth status` 是否有效
2. 模型配置是否存在并可访问
3. 飞书 Base / Table 是否存在、字段是否齐全
4. Pinterest 画板 URL 是否可访问
5. 本地文件夹路径是否存在、是否包含图片
6. `inspiration-index.md` 是否写在了预期 workspace

如果是分享给别人使用，优先检查：
- skill 包内是否混入了真实配置
- 本机私有配置是否仍留在 `~/.claude`
- 是否误把 `tmp/`、索引文件、个人路径一起打包了

---

## 十四、对外分享建议 📤

如果你要把这个技能分享给其他人，建议只分享：

- `aesthetic-promotion/` 整个 skill 文件夹
- `templates/` 下的示例模板
- `references/` 下的说明文档

不要一起分享：
- `~/.claude/aesthetic-promotion.local.json`
- `~/.claude/aesthetic-promotion.model.json`
- 任何真实 token、key、URL、路径

---

## 十五、联系方式 💌

如果你希望给这个技能补上作者信息、协作入口或问题反馈方式，可以使用以下信息：

- 作者：`Siyuan Jia`
- 邮箱：`jiasiyuan129@qq.com`
- GitHub / 项目主页：`[请填写]`
- 问题反馈入口：`[请填写]`

如果你准备把这个 skill 对外分享，建议至少保留一项有效联系方式，方便后续答疑与版本更新。🌷

---

## 十六、后续可扩展方向 🚀

如果后续继续迭代，这个 skill 还可以扩展：

- 支持更多图片来源（如网页采集、其他素材平台）
- 支持更细粒度的风格标签体系
- 支持多表 / 多库分层管理
- 支持 prompt 版本管理与回写
- 支持更明确的团队协作与审校流程
- 支持对生成结果做质量打分与反馈闭环

---

如果你正在阅读这个 README，说明你拿到的是 skill 包本体；真正的本机私有配置应始终与 skill 包分离保存。