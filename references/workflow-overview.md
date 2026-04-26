# Workflow overview

## 核心能力映射
- Pinterest 导入：`scripts/run-pinterest-flow.sh`
- 本地文件夹导入：`scripts/run-local-flow.sh`
- 飞书 bootstrap：`scripts/run-bootstrap.sh`
- 索引重建：`scripts/run-index-rebuild.sh`
- 灵感检索与提示词生成：`scripts/run-prompt-flow.sh`

## 创建 / 同步流程
1. 明确来源：Pinterest 画板或本地文件夹
2. 检查前置条件与目标飞书库
3. 首次场景时创建或连接飞书灵感库
4. 跑导入脚本，把基础字段和分析字段写回飞书
5. 自动同步 `inspiration-index.md`
6. 询问是否继续生成设计 prompt

## 提示词生成流程
- `brief_only`：只给设计需求，由轻量索引召回，再命中飞书记录
- `explicit_references`：用户提供 `sourceId` / `pinId` / `pinUrl`
- 输出固定三版：`推荐版` / `增强版` / `强约束版`

## 不该混淆的事情
- “创建审美库 / 同步新增图片” 是导入链路
- “根据灵感库出 prompt” 是检索与生成链路
- “修索引 / 修字段 / 查报错” 是维护链路