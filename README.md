# 微信读书 · Obsidian

把微信读书的阅读统计、单书阅读明细、划线和个人想法导出为 Obsidian Markdown。

## 功能

- **阅读统计**：周/月/年/总计的阅读时长、阅读天数、自然日均、读得最多的书，以及阅读排行、分类/作者/出版方/时段偏好、阅读勋章。
- **单书阅读明细**：起读/读完日期、累计时长、阅读天数、连续阅读和逐日阅读记录；服务端没有提供逐日数据时明确标注，不当作没有阅读。
- **笔记导出**：每本有划线或想法的书生成一篇笔记，按章节整理划线和想法/点评；散落笔记汇总到 `微信读书统计.md`，并附个性化推荐。
- **增量同步**：笔记数量没有变化的书跳过正文抓取，只刷新单书阅读明细；有变化的书最多 3 本同时抓取。

## 使用

1. 准备 `wrk-` 开头的微信读书 API Key，在“微信读书”面板中粘贴并校验。
2. 填写 Obsidian 导出目录的绝对路径；留空则只保存本地快照，不写文件。
3. 点击“立即同步”。已同步过的数据可以离线“重新导出”，不会再次请求微信读书。
4. 可选“补充出版社、分类、ISBN”，会为每本有变化的书额外请求详情，速度较慢。

## 导出内容

- `微信读书统计.md`：阅读统计表、阅读偏好、笔记本概览和个性化推荐。
- 单书笔记：每本书一篇 .md，包含概览、阅读明细、划线和想法/点评。
- 同名书按 `bookId` 区分文件，避免不同书籍被合并。

## Obsidian 合并规则

```markdown
<!-- weread-export-start -->
自动更新内容，下次同步会整块替换。
<!-- weread-export-end -->

## 我的整理
这里的手写内容会保留。
```

- 写在这对标记之外的内容不会覆盖，frontmatter 中自己新增的字段（如 `rating`、`status`）也会保留。
- 自动更新区内的手写修改会在下次同步时被替换。
- 没有标记的旧笔记不会被覆盖：旧正文保留，新导出追加到末尾并给出提示。
- 每次写入前会把已有笔记备份到目标目录下的 `.weread-obsidian-backup/`，不会主动删除旧笔记。

## 笔记字段（可用于 Dataview）

`title`、`author`、`tags`、`bookId`、`source`、`type`、`status`、`progress`、`started`、`finished`、`last_read`、`last_noted`、`read_days`、`reading_time_seconds`、`cover`、`publisher`、`category`、`isbn`、`weread_rating`、`weread-url`。

```dataview
TABLE author, status, progress, last_noted
FROM #读书笔记
SORT last_noted DESC
```

```dataview
LIST
FROM #读书笔记
WHERE status = "在读"
SORT file.mtime DESC
```

## 说明

- 当前官方接口只支持导出划线和想法/点评内容；书签只统计数量，不能导出内容。
- 书籍和划线链接使用接口返回的 `readerLink` / `deepLink`，不手工拼接链接。
- 抓取失败不会覆盖已有快照，失败的书籍会在统计笔记中标注为数据缺失。
- 网络请求只发往微信读书官方 Agent Gateway；API Key 仅保存在本机，不写入笔记或仓库。

## License

MIT
