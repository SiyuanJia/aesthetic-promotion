# Setup and config

## 首次运行前要检查什么
1. `node` 可用
2. `lark-cli` 已安装
3. `lark-cli auth status` 为有效登录状态
4. 模型配置已通过环境变量或用户本地私有配置提供
5. 是否已有可用的飞书 Base / Table

## 用户私有配置文件
推荐把本地默认值保存在：
- `~/.claude/aesthetic-promotion.local.json`

可保存这些值：
- `defaultBaseToken`
- `defaultTableId`
- `defaultTableName`
- `defaultBaseName`
- `defaultBoardUrl`
- `defaultLocalFolder`
- `defaultChromePath`
- `defaultFolderToken`
- `timeZone`
- `pinterestBatchSize`
- `localBatchSize`

## 模型配置来源
优先级：
1. 环境变量
2. `AESTHETIC_PROMOTION_MODEL_CONFIG` 指向的本地 JSON
3. `~/.claude/aesthetic-promotion.model.json`

## bootstrap 何时需要跑
满足任一条件时，优先跑 bootstrap：
- 用户明确说“创建审美库”
- 当前没有 `baseToken` / `tableId`
- 用户想新建一个飞书灵感库，而不是沿用现有表
- 需要补齐灵感库必需字段

## bootstrap 能做什么
`run-bootstrap.sh` 会：
- 检查 `lark-cli` 是否存在
- 检查是否已登录
- 需要时创建 Base
- 需要时创建 Table
- 补齐灵感库所需字段
- 如果带 `--persist`，把默认 base/table 写入用户本地私有配置

## wrapper scripts 约定
- wrapper 只调用 skill 包内的 `lib/` 代码
- 优先输出 JSON，方便 skill 判断下一步
- 对缺失参数直接给出清晰报错，不做隐式猜测