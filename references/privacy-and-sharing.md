# Privacy and sharing

## 可以分享什么
推荐只分享：
- `aesthetic-promotion/` skill 文件夹
- `templates/` 下的示例模板
- `references/` 下的文档
- `evals/evals.json` 的样例设计

## 不应打包分享什么
- 真实 API key
- 真实模型配置文件
- 真实 Pinterest board URL
- 真实本地文件夹路径
- 真实 Base token / Table ID
- 任何包含个人默认值的本地配置文件

## 推荐做法
- 把默认配置保存在 `~/.claude/aesthetic-promotion.local.json`
- 把模型配置保存在 `~/.claude/aesthetic-promotion.model.json`
- 分享前只保留 `templates/*.example.json`
- 运行产物如 `inspiration-index.md`、`tmp/`、下载图片、上传 staging` 不应作为 skill 包一部分分享

## 分享前检查
- skill 内不应依赖 repo-root 文件
- skill 内不应包含绝对本机路径
- skill 内不应包含真实 token、key、URL 或个人目录