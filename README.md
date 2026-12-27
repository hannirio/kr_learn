# KR Learn · 延世韩国语精学工作台

面向中文学习者的韩语自学应用。网页、Android 和 iOS 共用 [www/](www/) 中的一套界面、课程和学习逻辑。游客可以直接学习，登录后可通过 Supabase 同步进度。

Web 1.2.0 在原项目 `ffc0b5d` 基础上新增了按账号隔离的进度存储、移动端续学、智能复习、错题本、听说训练、跨课知识库、可选在线助教和分课语音下载。当前收录第 1 册第 1–10 课和第 2 册第 1 课，共 **11 课、1,211 个生词条目、85 个语法点、240 句对话、110 道选择题**。

[系统架构](#系统架构) · [本地运行](#本地运行) · [前端入口](#前端入口) · [听说与知识库](#听说与知识库) · [课程维护](#课程维护) · [进度与同步](#进度与同步) · [韩语朗读](#韩语朗读) · [离线与更新](#离线与更新) · [移动端与发布](#移动端与发布) · [已知问题与验证](#已知问题与验证)

> **第一次使用新版**　先在原设备、原站点打开应用，通过“学习备份”查看旧记录。旧版没有记录本机数据所属的账号，新版保留原件，确认归属后再导入。[查看迁移和恢复说明](#先保留旧记录)

[五阶段验收与提升分析](docs/五阶段验收与提升分析.md) 包含三个工程版本的实测对比、跨阶段操作链、成本和发布风险。

## 系统架构

```mermaid
flowchart TD
    Browser["浏览器"] --> Web["共用网页 · www/index.html + app.js"]
    Android["Android · BridgeActivity"] --> URL["Capacitor WebView · server.url"]
    IOS["iOS · CAPBridgeViewController"] --> URL
    URL --> Web
    Embedded["独立离线版 · 安装包内置 www"] --> Web
    Web --> Sessions["今日学习 · 听说 · 知识库"]
    Sessions --> Progress["KRStudyData · 进度读写"]
    Progress --> Local
    Sessions --> Tutor["按需 POST /api/tutor"]
    Tutor --> AI["可选 Workers AI"]
    Web --> SW["Service Worker · 同源静态资源"]
    SW --> Assets["Cloudflare 静态资源 · www/ 和课程 JSON"]
    SW --> AppCache["页面与课程缓存"]
    Web --> Local["localStorage · 本地进度和偏好"]
    Web --> Cloud["Supabase Auth + user_progress"]
    Web --> Speech["speakKorean · 客户端 MP3 缓存"]
    Speech --> Worker["Cloudflare Worker · /api/tts"]
    Worker --> Google["Google Translate TTS"]
    Speech --> Fallback["原生插件或浏览器语音"]
```

- **网页**使用原生 JavaScript 操作 DOM。静态服务器即可提供课程和四个学习面板。首次访问或 Service Worker 未接管时，页面直接请求静态资源。
- **手机端**使用 Capacitor 8。当前 [capacitor.config.json](capacitor.config.json) 把 `server.url` 设为 `https://kr-learn.riolearnkr.workers.dev`，两端启动时加载该地址。`webDir` 仍是 `www`，同步到安装包的资源与实际打开的远程页面可能处于不同版本。另有独立离线构建，保留原有安装版的应用标识和访问来源。
- **云端服务**分两部分。[wrangler.jsonc](wrangler.jsonc) 为 `kr-learn` Worker 指定入口 [worker/index.mjs](worker/index.mjs)，并把静态目录 `./www` 绑定为 `ASSETS`。Worker 处理 `/api/tts` 和 `/api/tutor`，后者默认关闭模型推理。账号和进度由前端直连 Supabase，课程内容来自 Git 中的 JSON 文件。

### 按任务找代码

| 要改什么 | 从哪里开始 | 一起检查 |
| --- | --- | --- |
| 课程与练习 | [www/data/](www/data/) | [scripts/catalog.cjs](scripts/catalog.cjs) 自动生成 [lessons.js](www/lessons.js) |
| 学习界面和阅读位置 | [index.html](www/index.html)、[app.js](www/app.js)、[mobile.js](www/mobile.js) | [src/input.css](src/input.css) 和 Tailwind 扫描范围 |
| 账号、进度与备份 | [progress.js](www/progress.js)、[backup.js](www/backup.js) | `initAuth`、`scheduleSync` 和 Supabase 的 `user_progress` |
| 今日学习 | [study.js](www/study.js)、[study.css](www/study.css) | `KRStudyData` 读写学习事件 |
| 听说训练 | [listening.js](www/listening.js)、[listening.css](www/listening.css) | `KRListening.open`、`speakKorean`、`study.js` 的听写统计与重练 |
| 跨课检索和笔记 | [knowledge.js](www/knowledge.js)、[knowledge.css](www/knowledge.css) | `KRKnowledge.open`、`grammarId`、`KRMobile.jump`、`doc.library` |
| 助教 | [tutor.js](www/tutor.js)、[worker/tutor.mjs](worker/tutor.mjs) | [可选绑定配置](wrangler.tutor.jsonc)，本地讲解与练习由知识库提供 |
| 语音下载 | [offline.js](www/offline.js)、[offline.css](www/offline.css)、[audio.js](www/audio.js) | `KRAudio` 供播放、下载和清理共用 |
| 韩语语音 | `www/app.js` 中的 `speakKorean`、[worker/](worker/) | 客户端音频缓存、原生插件和浏览器语音 |
| 离线访问和更新提示 | [www/sw.js](www/sw.js)、[www/version.json](www/version.json) | `initHotUpdate`、部署后的响应头 |
| 手机安装包 | [android/](android/)、[ios/](ios/)、[capacitor.config.json](capacitor.config.json) | [Android 构建工作流](.github/workflows/build-android.yml)、远程启动地址 |

## 本地运行

在仓库根目录执行。已提交 [styles.css](www/styles.css) 和 [Supabase 浏览器脚本](www/vendor/supabase.js)，只预览现有页面时可以直接使用 `npm run preview` 或以下等价命令。

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory www
```

打开 [http://127.0.0.1:8000/](http://127.0.0.1:8000/)。直接双击 HTML 时，浏览器可能拦截 `file://` 下的课程请求。静态服务器只运行网页，**本地预览的发音和账号操作仍可能访问已配置的远程服务**。

开发和构建使用 Node.js 22 或更高版本，CI 使用 Node.js 22。依赖以 [package-lock.json](package-lock.json) 为准。以下命令适用于 macOS / Linux。

```sh
npm ci
npm run build
```

| 任务 | 命令与文件 |
| --- | --- |
| 修改页面或交互 | 直接编辑 [www/index.html](www/index.html) 和 [www/app.js](www/app.js)，刷新页面。没有 JS 打包步骤 |
| 修改样式 | 编辑 [src/input.css](src/input.css) 或 [tailwind.config.js](tailwind.config.js)，运行 `npm run watch:css` 持续编译或 `npm run build:css` 编译一次 |
| 更新浏览器依赖 | `npm run sync:vendor` 把 Supabase JS 的 UMD 文件复制到 `www/vendor/supabase.js` |
| 重建网页资源 | `npm run build` 生成课程目录、复制 Supabase 脚本、编译 CSS。三个输出均由 Git 跟踪 |
| 更新原生工程 | `npm run cap:sync` 先构建网页，再执行 `npx cap sync`。不会发布网站或生成安装包 |
| 生成独立离线工程 | `npm run cap:offline` 构建网页并在 `build/offline-native/` 生成一组独立标识的原生工程，校验两端的内置文件 |
| 运行测试 | `npm test` 检查目录和数据合并、数据库保护、复习算法。`npm run test:browser` 使用 Python Playwright 做界面回归 |

[package.json](package.json) 中的 `main: app.js` 不参与浏览器启动。Tailwind CSS 3.4.19 扫描页面和交互脚本，新增模板时同步检查 `tailwind.config.js`。

## 前端入口

[www/index.html](www/index.html) 定义选课、四个学习面板、账号、设置和备份窗口。脚本依次加载 Supabase、课程索引、进度模型、备份、音频存储、主流程、阅读器、今日学习、助教、听说训练、知识库和离线管理。页面没有 JS 打包步骤。

1. `DOMContentLoaded` 启动语音、课程选择、事件绑定、备份、游客分区、认证及版本检测。识别到账号后切换到对应分区。
2. `loadLesson` 中止上次请求，检查返回的课号、词条与题目，再应用最新请求。只有成功切课才保存相应路径。`applyLessonData` 从当前分区取记录，更新标题、筛选和四个面板。
3. `switchTab` 切换面板并停止朗读。`bindGlobalEvents` 绑定固定控件，动态卡片的点击由 `main` 委托处理。
4. 阅读器监听 `kr:beforeload`、`kr:lesson`、`kr:tab`，记录每个身份、课程、模块的阅读位置。`kr:profile` 和 `kr:progress` 分别通知身份切换与学习记录变化。

| 标签页 | 主要函数 | 交互与状态 |
| --- | --- | --- |
| 生词精学 `vocabulary` | `renderPosFilters`、`renderVocabulary`、`toggleVocabMastery` | 中韩文、词性、音变和例句搜索，双语遮罩，未掌握筛选，`masteredIds` 记录掌握状态 |
| 核心语法 `grammar` | `renderGrammar` | 按 `collapsedGrammarIds` 展开或折叠语法卡片，例句可朗读 |
| 课文对话 `dialogues` | `renderDialogues`、`startOrToggleDialoguePlayback` | 翻译遮罩、音变提示、单句发音、分段和全篇连播，标签数字按句数统计 |
| 随堂测验 `exercises` | `renderExercises`、`updateQuizSummaryUI`、`saveChange` | 每题实时保存。作答中显示答对数与已答数，完成后给出总分和解析 |

### 手机阅读与今日学习

- 在手机端点击右上角设置，可访问账号、学习备份、语速、深色模式、字号和续学开关。在生词面板展开“筛选与遮罩”使用搜索、词性或隐藏语言功能。隐藏韩文时一并隐藏音变提示。阅读时支持上一条、下一条、回顶部和朗读控制。
- “今日学习”默认先安排到期词，再补充所选课程的新词。可选每组 5、10 或 20 个，支持看韩文、看中文和听音写词。手动掌握标记与复习计划分别记录。
- 自评“记得”按 1、3、7、14、30、60、120 天推进。“轻松”多进一级，“困难”回到 1 天，“忘了”在本组追加一次并安排 10 分钟后复习。再次自评会更新下次时间。这是可调规则，未按个体学习效果校准。
- 错题本根据历史答题和重做结果生成，支持筛选、打乱选项、组卷及回看相关语法。重做按原始选项下标判分，不改变原课测验成绩。学习统计按设备本地日期汇总。退出练习保留已完成操作，不保留当前组的随机顺序。

## 听说与知识库

从 **今日学习** 或 **学习设置** 可打开听说、知识库和离线下载。生词面板有知识库直达按钮，会带入本课搜索词。对话面板另有听说训练入口。

- **听说训练** 支持精听、盲听、留白跟读、听写与角色扮演，覆盖 44 段、240 句。四档语速为 0.7、0.85、1、1.2 倍。可以逐句循环或整段连播，暂停朗读后从本句重读。听写以 NFC 规范化后对齐字符，忽略空格和标点，标出错字、漏字和多字。统计页按最近一次提交列出待订正句，可定位到原句重练。
- **练习计次** 精听和盲听以完成示范为准，同句循环不重复计数。跟读计示范后完成的留白，角色练习计用户点击确认。听写按有效提交计次。系统没有自动识别真实发音或给口语打分。
- **临时录音** 支持录音的安全网页需用户点击才申请权限，每次最多 30 秒。音频仅在当前页面回放，换句、切换模式、换号或关闭时释放。原生壳未声明录音权限，自动提供无录音练习。
- **知识库** 打开时按课程建索引。3,282 条资料含 1,211 个生词、1,636 条例句、85 个语法点、240 句对话和 110 道题。可按内容、课程和个人资料筛选，同形词保留独立义项，例如 `일` 在三课中的三个含义。可比较词汇或语法、回原课、直接听练指定句子。92 道题有明确语法关联，其他字面匹配单列。暂不做韩语词形还原。
- **收藏与笔记** 收藏词中到期或未练且未手动掌握的词，可在“今日学习”内单独练习，沿用同一复习日程。笔记最长 2,000 字。不同标签页修改同一笔记时，无草稿则自动更新，有草稿则展示新版本供核对。只有确认后才用草稿覆盖已看到的新版本。
- **本地学习助手** 用本机教材解释、对照和出题。这些临时练习不会改动随堂成绩或错题记录。

### 在线助教的启用边界

[客户端](www/tutor.js) 只在点击“发送给在线 AI”后发起请求，用户可先预览教材片段。正文只有 `question`（上限 500 字符）与 `context`（上限 3,000 字符），不带账号凭证、收藏、个人笔记、听写原文或录音。请勿在问题中输入隐私信息。回答作为纯文本显示。网络、限流或模型不可用时，界面明确标注本地教材。

[Worker](worker/tutor.mjs) 提供 `GET /api/tutor` 查询可用性，`POST /api/tutor` 处理提问。浏览器发送到同源，原生应用发送到配置的远程 Worker。本地静态预览无模型推理。默认 [wrangler.jsonc](wrangler.jsonc) 未绑定模型，使用可选的 [wrangler.tutor.jsonc](wrangler.tutor.jsonc) 时需先核对独立的限流命名空间、真实访问范围与费用预算。该配置沿用原 Worker 名称，发布会影响同名服务。此处没有执行部署。

可选配置使用 [Workers AI 绑定](https://developers.cloudflare.com/workers-ai/configuration/bindings/)、[Llama 3.3 模型](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) 和 [请求限流](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)。推理在远端执行，可能产生费用。当前按来源和共享键限频，限频不提供身份认证或总费用上限。开放公网前应另行配置访问控制和预算。真实模型的中文和韩语讲解质量仍需抽查。

## 课程维护

每课一个 [www/data/bookN/lessonM.json](www/data/) 文件，按需加载。下表按条目计数，跨课重复出现的词汇分别计入。

| 目录 | 课数 | 生词 | 语法点 | 语法例句 | 对话段落 | 对话句数 | 测验题 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [第 1 册](www/data/book1/) | 10 | 1,133 | 77 | 387 | 40 | 216 | 100 |
| [第 2 册](www/data/book2/) | 1 | 78 | 8 | 38 | 4 | 24 | 10 |
| 合计 | 11 | 1,211 | 85 | 425 | 44 | 240 | 110 |

### JSON 字段

| 位置 | 当前数据结构 |
| --- | --- |
| 课头 | `lesson_id` 为册内课号，`title` 为韩文标题，`title_cn` 为中文标题 |
| `vocabulary[]` | `id`、`korean`、`chinese`、`pos`、`pronunciation_note`、`example_kr`、`example_cn` |
| `grammar[]` | `id`、`pattern`、`meaning`、`usage` 和 `examples[]`。每条例句使用 `kr`、`cn` |
| `dialogues[]` | `section` 和 `lines[]`。每句使用 `speaker`、`korean`、`chinese`、`pronunciation_note`。生词和对话的音变提示均可为 `null` |
| `exercises[]` | `id`、`type`、`question`、`options`、`answer_index`、`explanation`。现有题型均为 `choice`，四选一，正确答案下标从 0 开始 |

### 新增一课

1. 参考 [第 2 册第 1 课](www/data/book2/lesson1.json) 建立新文件。保持词条、语法和题目的字符串 ID 稳定且课内唯一。第 1 册示例为 `v1_1`、`g1_1`、`e1_1`，第 2 册使用 `b2_` 前缀。
2. 执行 `npm run build:catalog`，由生成器根据目录提取册号、课号、标题、词条 ID、题目答案、语法例句数量及各段对话句数，并检查可朗读字段。选课菜单自动更新。
3. 核对 `study.js` 中按题目关联语法的映射，运行 `npm test`。改动已有路径、ID、选项顺序、例句顺序或对话行号会影响旧记录，须先设计迁移。
4. 发布前运行 `npm run build` 和界面测试，更新 [www/version.json](www/version.json) 并检查生成文件。

## 进度与同步

### 先保留旧记录

本地学习记录跟着网页来源、浏览器用户和 WebView 走。工程目录的副本不包含这些数据，也不包含 Supabase 数据库。换到本地预览地址看不到旧站点的浏览器记录是正常现象。不要清理浏览器网站数据或卸载原应用来迁移。

1. 如果旧版使用过账号，在**原来的站点和浏览器**打开新版，先登录同一账号并等待同步完成。首次读到的云端快照保留在当前账号的 `originalCloud` 备份中。仅登录且本机没有新增进度时，不会主动改写旧版云端记录。
2. 用顶部的 **学习备份** 打开管理窗口，手机端从设置进入。检测到未分账号的旧版记录时，先导出旧版原件，再核对身份和数量。确认属于自己后选择 **导入当前身份**。未登录时目标为本机游客。可以继续使用游客身份，登录后也可明确选择导入游客进度。
3. 旧版本地键原样保留。导入后通过 **导出当前进度与备份** 保存 JSON。新版备份仅能恢复到相同账号，游客备份仅导入游客。恢复补齐缺项，保留已有答案和手动取消的掌握标记。重置或导入前的最近一份快照可直接找回。
4. 已知的词条和题号按目录校验。跨册共用课号的词条按真实 ID 拆开，旧版误存到其他课的答案只在 ID 能唯一定位时归回原课。无法识别的本地项仍保存在原件中。云端出现未知项或不兼容格式时暂停写入，避免覆盖。请保留原件，核对课程版本后再处理。

### 存储和合并规则

[progress.js](www/progress.js) 管理记录结构、迁移和同步，[backup.js](www/backup.js) 实现备份窗口。业务资料按 `kr_learn_v2:<用户ID>` 或 `kr_learn_v2:guest` 保存。JSON 备份不导出登录凭证，仍含个人学习信息，请妥善保管。

| 字段 | 含义 |
| --- | --- |
| `doc.words`、`doc.quizzes` | 用 `book1-01` 等课程键分组。词条和题目各有自己的值与版本。取消掌握写入 `false`，课内重置创建新一轮，旧轮次的操作不能恢复已清空的内容 |
| `doc.library` | 可选。以课程路径和条目 ID 为键。`favorite` 和 `note` 分别带版本，取消收藏和清空笔记同样保留版本。导入仅补缺项 |
| `doc.events` | 每条复习、答题、重做及听说事件都有唯一 ID。听说仅记时间、路径、模式、段和句号索引，听写另记对错。合并时按 ID 去重。旧版没有逐题时间，导入的旧答案只参加累计统计 |
| `doc.last` | 上次成功选择的课程路径和版本。登录初次同步可恢复上次课程，手动同步不会强制跳课 |
| `pending` | 该身份是否有待上传进度。退出不清除。游客只保存本地数据 |
| `:previous`、`:beforeMerge`、`:originalCloud`、`:originalLocal` | 最近一次重置或导入前、存在本地改动的合并前、首份远程记录、导入的旧版本机原件。可随当前进度一起导出 |
| `:reader:…`、`:tab` | 按身份在本机记住模块和阅读位置。语速、主题、字号等显示偏好按设备保存 |

- `initAuth` 使用 Supabase JS 2.119.0 和客户端可发布密钥。注册和重发验证邮件共用 `getAuthRedirectUrl`。本机预览默认回到配置的远程站点，调试登录时检查允许回跳地址。
- `activateProfile` 在切换身份时关闭练习、清空旧界面并更换存储分区。旧会话的异步结果不能写入新身份。各身份手动导入前都需确认。
- 生词标记、每道题、复习反馈、听说事件、收藏、笔记和重置都会先写本地。`scheduleSync` 合并短时间内的请求，默认等待 350 毫秒。手动同步、恢复联网或页面回到前台时立即检查。请求失败保留本机记录并逐步延长重试间隔。
- `reconcile` 先读取远端，再按课程、轮次和条目合并。同一轮同一项的冲突按时间版本和唯一标记排序，设备时间偏差可能影响先后。写入成功后再次读取本机，确认期间新增的修改不会被误标为已同步。

### 云端兼容和上线边界

沿用 `user_progress` 表中的 `user_id`、`mastered_vocab`、`quiz_scores`、`last_lesson`。生词和测验的旧版显示字段仍保留。`quiz_scores.__kr_v2` 额外保存完整新版记录、版本号和前一版本号。读取时校验两份信息是否一致。更新按用户和旧版本号过滤，首次插入遇到重复键或条件更新未命中时重新读取并合并，最多尝试四次。

- 发布前核对实际表的 JSON / JSONB 字段、`user_id` 唯一性和用户行级读写权限。仓库没有线上建表、授权和登录配置的完整副本。
- [protect_progress.sql](supabase/protect_progress.sql) 是可选的数据库写入保护。它在行已升级后拒绝旧版或过期客户端直接覆盖。先备份数据库，在测试环境验证再决定是否应用。[remove_protection.sql](supabase/remove_protection.sql) 仅移除此保护，保留学习记录。运行网页、测试或构建命令均不会对线上数据库执行这些 SQL。
- 未安装保护时，旧客户端仍可能绕开前端的版本检查。上线前应让各端刷新到相同版本。首次迁移旧行时尽量避免不同版本同时写入。测试时使用隔离账号，避免本地预览与线上账号混用。
- 1.2 可直接读取 1.1 的进度。写入听说或收藏笔记后，1.1 的严格校验会拒绝新格式。发版时统一更新客户端，保留新版导出与原版备份，不能把回退代码当作数据降级。
- 历史记录随学习次数增长，当前版本仍用本机存储和整行快照。若遇到容量或网络错误，先导出再处理，不要清空网站数据。

## 韩语朗读

`speakKorean` 供生词、例句、对话共用。播放时高亮对应卡片和文字，`speakSessionId` 阻止过期的异步回调继续播放。语速由客户端控制。

1. `getTTSEndpointUrl` 构造 `GET /api/tts?lang=ko&text=...`。`localhost`、`127.0.0.1`、`capacitor:` 和 `file:` 使用 `CLOUD_TTS_ORIGIN`，其他页面使用当前来源。通过局域网 IP 预览时，单纯的静态服务器无法处理同源 `/api/tts`。
2. `fetchOrGetCachedTTSBlob` 通过 `KRAudio` 按完整 URL 查浏览器 Cache Storage 中的 `kr-learn-tts-v1`，无 Cache Storage 时尝试 IndexedDB。未命中时请求语音，只保存非空的音频响应。`Audio` 通过 Blob URL 播放，结束或中止时释放 URL。
3. [Worker](worker/index.mjs) 校验去除首尾空白后的 `text`，长度须为 1–200，`lang` 默认 `ko`。先查 `caches.default`，未命中时转发至 `translate.google.com/translate_tts`。成功返回 `audio/mpeg`，设置一年缓存头并异步写入边缘缓存。接口允许跨域，`OPTIONS` 返回 204，参数错误返回 400，不支持的方法返回 405，上游返回非成功状态时返回 502。
4. 获取或播放 MP3 失败时，`playFallbackSystemTTS` 优先使用已探测到韩语音色的 Capacitor `TextToSpeech` 插件，否则尝试浏览器 `speechSynthesis`。离线朗读取决于已缓存音频和设备可用的语音。

连播时，`startOrToggleDialoguePlayback` 按 `dialogues[].lines[]` 的顺序建立播放队列，范围可选单段或全篇。页面自动滚动到当前句并高亮，句间停顿 800 毫秒。暂停会中止当前句，继续时从该句开头重播。切课、切换标签或点击其他朗读按钮会停止连播。

## 离线与更新

**离线下载** 分开显示网页教材与语音状态。语音可选对话、生词、词汇例句、语法例句或整课，显示条数和实际文件大小。最多并发两条，暂停或关闭后重新下载只补缺失项。下载前确认网络与空间。当前全书有 3,087 条可朗读文本，按原文去重为 2,757 条。语音和 `kr_learn_offline_audio_v1` 下载清单由设备各账号共用，清理时保留其他已下载课共用的音频。离线恢复后，已登录身份的记录按原同步流程补传。

| 机制 | 生效范围 |
| --- | --- |
| [www/sw.js](www/sw.js) 安装 | 完整下载页面、样式、脚本和课程清单中全部 JSON 到 `kr-learn-app-v3` 后接管页面。安装失败时不主动清空旧版缓存 |
| 静态请求 | 受控页面的同源 GET 优先走网络，成功的基础响应写入缓存。网络请求抛错时查缓存，导航可回退到 `/index.html`。普通 HTTP 404 不触发此回退 |
| 离线边界 | 首次使用需联网完成安装。浏览器缓存可能被清理，远程 WebView 仍需单独验证冷启动。`/api/*`、`/version.json`、`/sw.js` 和跨域请求绕过此缓存，MP3 另行管理 |
| [www/version.json](www/version.json) | `initHotUpdate` 在 HTTP(S) 页面启动时检查版本，首次成功读取的 `version` 作为本次页面基准。返回前台时至少间隔 120 秒再检查，检测到新版 Service Worker 安装时也可强制检查 |

版本变化时显示 `notes` 和刷新按钮，用户点击后调用 `location.reload()`。没有固定周期轮询。发布后若要提醒已打开页面，应更改 `version`。修改预缓存清单时可同步调整 `APP_CACHE_NAME`。改应用资源缓存名不会清除语音缓存。

Worker 对经其代码处理的 `/sw.js` 与 `/version.json` 设置禁缓存响应头。线上静态资源的实际路由与响应头需在部署环境确认。网页刷新只更新 Web 内容，原生插件或权限变更仍需重新打包。

## 移动端与发布

应用名为“延世韩国语”，Android 和 iOS 标识均为 `com.krlearn.app`。依赖锁定 Capacitor 8.6.2 和 `@capacitor-community/text-to-speech` 8.0.2。首次准备原生工程或修改插件、网页资源、Capacitor 配置后，在根目录执行 `npm run cap:sync`。

| 平台 | 工程入口与配置 | 构建方式 |
| --- | --- | --- |
| Android | [MainActivity.java](android/app/src/main/java/com/krlearn/app/MainActivity.java) 继承 `BridgeActivity`。[AndroidManifest.xml](android/app/src/main/AndroidManifest.xml) 声明网络权限。[variables.gradle](android/variables.gradle) 配置最低 SDK 24、编译和目标 SDK 36 | Java 21、Android SDK 36、Gradle Wrapper 8.14.3。`npm run cap:android` 打开 Android Studio |
| iOS | [AppDelegate.swift](ios/App/App/AppDelegate.swift) 配置场景，[SceneDelegate.swift](ios/App/App/SceneDelegate.swift) 创建 `CAPBridgeViewController`。[Package.swift](ios/App/CapApp-SPM/Package.swift) 使用 Swift Package Manager 集成 Capacitor 与语音插件 | 部署目标 iOS 15.0。安装 Xcode 后执行 `npm run cap:ios` 打开工程，签名和归档在 Xcode 中处理 |

网页副本位于 `android/app/src/main/assets/public/` 和 `ios/App/App/public/`，由 Capacitor 生成并被 Git 忽略。修改网页请回到 `www/`。插件依赖由同步命令更新，留意 `android/capacitor.settings.gradle`、`android/app/capacitor.build.gradle` 和 iOS 的 `Package.swift` 的差异。

### 独立离线构建

`npm run cap:offline` 调用 [scripts/offline-native.cjs](scripts/offline-native.cjs)。脚本复制工程并去掉副本中的 `server.url`，用 `com.krlearn.app.offline` 区分安装标识。安装包内置网页与全部课文，联网下载语音后可离线使用。构建输出位于 `build/offline-native/android` 与 `build/offline-native/ios`，再次生成时会重建该输出目录。签名、编译和安装另行执行。

原安装版及原访问地址保持不变，两种应用本机进度隔离。迁移时先保留原应用、核实并导出进度，然后在离线版使用同一账号同步，或以相同身份导入备份。原生文件导出、冷启动和同步仍需真机验收。

### Android 调试包

```sh
npm run cap:sync
(cd android && ./gradlew assembleDebug)
```

[GitHub Actions 工作流](.github/workflows/build-android.yml) 在推送到 `main` 或手动触发时安装依赖、同步 Capacitor、配置 Java 21 并运行 `assembleDebug`。产物为 `android/app/build/outputs/apk/debug/app-debug.apk`，上传的构件名为 `kr-learn-android-debug`。

### 网页和原生版本

- 网页发布内容包括 `www/`、`worker/` 和 `wrangler.jsonc` 中的绑定配置。先执行 `npm run build`，核对输出与 `version.json`。仓库未锁定 Wrangler，也没有自动部署 Worker、发布 iOS 或分发正式签名包的工作流。实际云端发布方式需在部署环境核对。
- 更换网页域名时，同时检查 `capacitor.config.json` 中的 `server.url`、`www/app.js` 中的 `CLOUD_TTS_ORIGIN`、Supabase 邮件回跳白名单和新域名的 `/api/tts` 路由。已安装的壳仍带有打包时的地址。
- 网页提示版本来自 `www/version.json`，当前为 `1.2.0`。Android 版本在 [app/build.gradle](android/app/build.gradle) 中，iOS 版本在 [project.pbxproj](ios/App/App.xcodeproj/project.pbxproj) 中，两端当前均为 `1.0`、构建号 `1`。这些版本与 `package.json` 的版本各自维护。

## 已知问题与验证

### 本地回归检查

```sh
npm ci
npm test
npm run build
python3 -m pip install playwright==1.65.2
python3 -m playwright install chromium
npm run test:browser
```

- [进度测试](tests/progress.test.cjs) 覆盖跨册迁移、并发写入、重置、离线补传、账号隔离和存储异常。[数据库保护测试](tests/guard.test.cjs) 使用本地临时 PostgreSQL 实例 PGlite，测试保护脚本和回退脚本。
- [复习测试](tests/study.test.cjs) 检查复习间隔、到期优先、题目和语法关联、错题历史及统计。
- 浏览器回归分为 [主流程与进度](tests/browser.py)、[手机阅读器](tests/mobile.py)、[今日学习](tests/study.py)、[听说训练](tests/listening.py)、[知识库](tests/knowledge.py) 和 [离线冷启动](tests/offline.py)。只使用独立浏览器上下文和模拟服务，覆盖备份恢复、乱序切课、错误提示、断网重连、账号切换、离线课程、手机阅读位置与练习交互。
- [听说算法](tests/listening.test.cjs)、[知识库索引](tests/knowledge.test.cjs) 和 [跨模块测试](tests/integration.test.cjs) 检查语料覆盖、听写对齐、收藏合并、离线资源清单与模拟助教接口。
- [验证工作流](.github/workflows/verify.yml) 检查测试和构建输出。原有 Android 调试包构建仍由独立工作流处理。

### 实机和部署待验证项

网页测试不能代替 Android / iOS 安装测试。发布前核对真实 Supabase 渠道、线上响应头、客户端版本兼容、真实发音、原生 WebView 的备份文件下载与导入、离线重启和双设备登录。未部署的本地改动不会自动出现在已有远程网页或已安装应用中。
