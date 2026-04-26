---
name: aesthetic-promotion
description: |
  创建、同步、检索“审美库 / 灵感库”，并基于灵感库生成设计提示词。只要用户提到审美库、灵感库、Pinterest 画板同步、本地图片同步、飞书灵感库、inspiration-index、根据参考图出 prompt，就应该使用本 skill，即使用户没有明确说“skill”。
compatibility:
  requires:
    - Node.js
    - lark-cli
---

# aesthetic-promotion

## 任务目标
把 Pinterest 导入、本地文件夹导入、飞书写回、索引维护、灵感检索与提示词生成能力，整理成一个可单独分享的独立 skill 包。

## 入口路由
如果用户没有明确意图，先让用户在以下 4 类里选择，不要直接执行：
1. 创建审美库
2. 同步新增图片
3. 检索审美库，生成提示词
4. 其他需求

如果用户意图已经明确，则直接进入对应分支：
- 提到“创建审美库 / 做成灵感库 / 建一个飞书灵感库” → 意图 1
- 提到“同步 Pinterest / 同步本地文件夹 / 更新新增图片” → 意图 2
- 提到“根据灵感库出 prompt / 检索灵感库 / 给我三版提示词” → 意图 3
- 提到“索引修复 / 字段调整 / 排查失败 / 调试飞书库” → 意图 4

## 执行规则
- 优先调用 `scripts/` 下的稳定入口，不要直接手搓长命令。
- 意图 1 / 2 必须先确认来源是 Pinterest 画板还是本地文件夹。
- 首次运行或目标飞书库不明确时，先读 `references/setup-and-config.md` 并运行 `scripts/check-prereqs.sh`。
- 如需新建或连接飞书库，运行 `scripts/run-bootstrap.sh`。
- 导入完成后，必须确认 `inspiration-index.md` 已创建或更新。
- 导入完成后，必须主动询问用户是否继续进入“设计需求 -> 检索灵感库 -> 生成提示词”。
- 如果用户只是在问问题或排障，不要强行触发导入流程。

## 意图 1：创建审美库
1. 确认来源：Pinterest 画板 或 本地文件夹。
2. 阅读 `references/setup-and-config.md`。
3. 运行 `scripts/check-prereqs.sh`。
4. 如果目标飞书库不存在或用户希望新建，运行 `scripts/run-bootstrap.sh`。
5. Pinterest 走 `scripts/run-pinterest-flow.sh`；本地文件夹走 `scripts/run-local-flow.sh`。
6. 确认 `inspiration-index.md` 已创建或更新。
7. 询问是否继续生成设计 prompt。

## 意图 2：同步新增图片
1. 确认来源：Pinterest 画板 或 本地文件夹。
2. 如目标库或模型配置不明确，先运行 `scripts/check-prereqs.sh`。
3. Pinterest 走 `scripts/run-pinterest-flow.sh`；本地文件夹走 `scripts/run-local-flow.sh`。
4. 确认索引已更新。
5. 询问是否继续进入提示词生成。

## 意图 3：检索审美库，生成提示词
1. 用户只给 brief：运行 `scripts/run-prompt-flow.sh --brief ...`。
2. 用户给了明确参考：优先用 `--source-id` / `--pin-id` / `--pin-url`。
3. 输出必须保留三段：`推荐版` / `增强版` / `强约束版`。
4. 如需理解检索策略，读取 `references/workflow-overview.md`。

## 意图 4：其他需求
优先归类到以下能力：
- 重建 `inspiration-index.md`
- 检查或补齐飞书字段
- 排查同步失败 / 缺失记录
- 调整 prompt 生成逻辑
- 检查本地配置与分享安全性

按需使用：
- `scripts/run-index-rebuild.sh`
- `scripts/check-prereqs.sh`
- `scripts/run-bootstrap.sh`
- skill 包内运行时入口

## 参考资料
- 流程总览：`references/workflow-overview.md`
- 意图判断：`references/intent-routing.md`
- 安装、登录、配置：`references/setup-and-config.md`
- 分享与隐私：`references/privacy-and-sharing.md`

## Eval
`evals/evals.json` 当前只沉淀样例设计；当前阶段先不直接执行 eval。