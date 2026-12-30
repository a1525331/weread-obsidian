# 微信读书 · Obsidian（DSH 插件）

把微信读书的四周/月/年/总计阅读统计、单书逐日阅读明细、个人划线和想法导出到 Obsidian。由本地 WeReadLocalApp（Python + EXE）迁移为原生 DeepSeek Harness Cordis bundle，不再需要 Python、独立 EXE 或额外浏览器服务。

## 与通用微信读书插件的区别

本项目专注于 **WeReadLocalApp 兼容导出**：

- 保留“一本书一篇笔记 + `微信读书统计.md` 总览”的组织方式。
- 自动更新区使用 `weread-export-start/end` 标记，保留标记外手写正文和用户新增 frontmatter 字段。
- 写入已有笔记前备份到目标目录下的 `.weread-obsidian-backup/`。
- 同名书使用 `bookId` 区分，避免不同书籍被合并。
- 笔记计数未变化时跳过划线与想法正文，仍刷新单书阅读明细；变化的书最多 3 本并行抓取。

## 功能

- DSH 左侧栏原生面板：绑定账号、设置导出目录、同步、查看和重新导出。
- 用户资料：昵称、头像地址、签名和账号 ID 用于快照隔离（面板仅显示昵称）。
- 阅读统计：时长、天数、自然日均、读书排行、分类/作者/时段等偏好。
- 单书阅读明细：起读/读完日期、累计时长、阅读天数、连续阅读和逐日记录；服务端未提供时明确标注，不当作零阅读。
- 笔记导出：划线、个人想法/点评、统计总览和个性化推荐。
- 微信读书 Skill 1.0.7：推荐请求携带必要 `context`，`upgrade_info` 只提示、不阻断业务。

## 环境与安装

要求 Node.js 22.19+、DeepSeek Harness 0.2.2+（Web/Desktop 可用 profile）。

本地目录安装：

```bash
dsh plugin --profile web add /absolute/path/to/weread-obsidian
```

GitHub 安装：

```bash
dsh plugin --profile web add github:a1525331/weread-obsidian
```

安装后重启目标 Harness profile，在左侧栏打开“微信读书”。

## 使用

1. 在微信读书 Skill 页面取得 `wrk-` 开头的 API Key。
2. 在插件面板粘贴 Key，点击“保存并校验”。完整 Key 由 DSH `credentials` 服务保管，前端只能看到掩码。
3. 填写 Obsidian 导出目录的绝对路径；留空则只保存 DSH 本地快照。
4. 点击“立即同步”。默认采用增量同步；勾选“下次强制全量同步”可重新抓取全部正文。
5. 已同步后可离线“重新导出”，不会再次请求微信读书。

可选“补充出版社、分类、ISBN”会为每本变化的书额外请求书籍详情和进度，速度较慢。

## 数据与安全

- 凭据：DSH `credentials`，ID 为 `weread-obsidian/api-key`，不会写入仓库或插件配置。
- 普通配置与快照：`$DSH_HOME/storages/weread-obsidian/`；未设置 `DSH_HOME` 时使用 `~/.dsh/storages/weread-obsidian/`。
- 不同微信账号按 `userVid` 使用独立快照，不用旧账号数据做增量合并。
- 所有私人数据 API 通过 DSH `webServer` 路由 `auth: 'required'` 完成鉴权，只接受本机同源且 `peer.principal.kind === 'owner'` 的请求；未收到准入 Peer 时 fail-closed。
- 快照和 Obsidian 文件均通过同目录临时文件原子替换。已有 Obsidian 笔记先备份，插件不会主动删除旧笔记。
- 网络请求只发往微信读书官方 Agent Gateway。

## Obsidian 合并规则

```markdown
<!-- weread-export-start -->
自动更新内容，下次同步会替换。
<!-- weread-export-end -->

## 我的整理
这里的手写内容会保留。
```

没有标记的旧笔记不会被覆盖：旧正文保留，新导出追加到末尾并给出提示。自动更新区内的手写修改仍会被替换。

当前官方接口只支持导出划线和想法/点评内容；书签仅统计数量，不能导出内容。书籍链接使用接口返回的 `readerLink/deepLink`，不手工拼接阅读器协议。

## 开发与验证

```bash
npm run check
npm test
npm run verify
npm pack --dry-run
```

测试使用内存网关和系统临时目录，不需要真实 API Key，不读取或修改真实 Obsidian 库。

`legacy/` 仅保存在本地作迁移参考，含旧版默认书库路径，已加入 `.gitignore`，不会进入 npm 包或公开仓库。

## dsh-market 收录路径

dsh-market 的列表来自 `awesome-dsh-plugin/awesome-dsh-plugin`，不是直接向市场应用仓库上传条目。`publish/` 目录已备好现成的收录条目模板与分步说明：

- `publish/awesome-dsh-plugin-entry.yml`：把 `OWNER` 换成真实 GitHub 用户名后，复制为 `data/plugins/<owner>__weread-obsidian.yml` 提交。
- `publish/SUBMIT.md`：建仓库、补 `repository/homepage/bugs`、加 `dsh-plugin` topic、真实 profile 安装验证和 PR 步骤。

发布前还需完成：在真实 DSH profile 中安装验证面板渲染；仓库创建满 1 天后提交收录 PR。

本项目与腾讯/微信读书、DeepSeek 官方无隶属关系，仅为使用公开 Agent Skill 网关的社区插件。

## License

MIT
