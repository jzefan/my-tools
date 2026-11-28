# 新概念英语 1–4 册课文导入

打字记词 → 文章挑战的课文原本只有 `public/dicts/nce1.json` 里的 5 篇。现已改为按册加载，配套一个把点读稿转换成课文 JSON 的导入工具。

## 数据来源

`wychl/nce`：社区整理的《新概念英语》1–4 册配套 LRC（分美音 `us/`、英音 `uk/`），每句格式为：

```
[00:02.71]Excuse me! | 打扰一下！
```

每行「英文 | 中文」正好对应系统 `articles[].sentences` 的 `[[en, zh], ...]` 结构。

> 教材课文的版权归原作者与出版社所有，相关开源仓库仅提供播放器和学习资源、并不持有内容版权，通常声明仅供个人学习使用。用于教学或分发前请自行确认授权，建议配合正版教材使用。本仓库只提供转换工具，不内置课文文本。

## 一键导入

本机访问 GitHub 需显式走代理（端口 7897）：

```sh
cd /Users/jzefan/work/proj/doc-tools
https_proxy=http://127.0.0.1:7897 http_proxy=http://127.0.0.1:7897 \
  git clone --depth 1 https://github.com/wychl/nce.git /tmp/nce-source
pnpm nce:import /tmp/nce-source/us
```

把 `us/` 换成 `uk/` 即用英音版的文稿。也可以直接用任何含 `NCE1/`–`NCE4/` 子目录的本地目录，或自带教材文本转换出的 LRC。

脚本会输出四册统计，并生成（或覆盖）：

| 文件 | 分组名 | 文章 ID 段 |
|---|---|---|
| `public/dicts/nce1.json` | 新概念英语1册 | 1100– |
| `public/dicts/nce2.json` | 新概念英语2册 | 2100– |
| `public/dicts/nce3.json` | 新概念英语3册 | 3100– |
| `public/dicts/nce4.json` | 新概念英语4册 | 4100– |

格式：`{"v":4,"book":"新概念英语1册","articles":[{"title","titleZh","sentences":[[en,zh],...]}]}`。

## 加载逻辑

`src/typing/db.ts` 的 `ensureNce()` 遍历 `NCE_BOOKS` 四册：

- 进入「文章挑战」时 fetch 对应 JSON，缺册自动跳过，不影响其他册。
- 每册用 meta 键 `article:nce1` … `article:nce4` 记录已导入版本，版本取自数据文件的 `v` 字段。
- **以后增补课文，只要把该 JSON 的 `v` 加 1**，老用户数据库就会自动重新导入该册，不需要清缓存或改代码。
- 重新导入前会先清掉该册 ID 段内的旧文章，避免残留。

`TypingView.tsx` 的 `groupArticles()` 已按「入门 → 1 册 → 2 册 → 3 册 → 4 册」排序，无需改动。

## 验证

```sh
ls -l public/dicts/nce*.json
pnpm test:typing
pnpm build
pnpm dev:typing
```

界面里进入「文章挑战」，应出现 1–4 册四个分组，每组列出该册全部课文；任选一篇可「跟打 / 默写」。

## 数据说明

- 部分课只有 MP3、没有 LRC（例如第一册 `015&016`），脚本会报告数量并跳过这些课。
- 第一册文件名是两课合并（`001&002.Excuse Me.lrc`），实际收录的是奇数课课文；偶数课是书面练习，无音频稿。
- LRC 属点读稿，除正文外还含课号引导句和课文前的提问句；脚本只过滤 `Lesson N` 引导行，其余保留为可打字句子。
- LRC 没有中文标题，生成数据的 `titleZh` 为空，界面显示英文标题 + 句数。
- `docs/nce1-课文对照.md`、`docs/nce1-跟打纯文本.txt` 是导入前 5 篇的快照，全量导入后不再与系统内容同步。
