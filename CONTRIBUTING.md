# 参与贡献 🎋

谢谢你愿意给竹知了添砖加瓦！这是个为了好玩而生的项目，贡献门槛很低：会改一行 JS 就能上手。

## 本地跑起来

无构建、零依赖，克隆后直接用浏览器打开 `index.html` 就能玩。想用本地服务器的话：

```bash
python3 -m http.server 4173
```

## 代码地图

| 文件 | 干什么的 |
| --- | --- |
| [index.html](index.html) | 页面骨架和按钮 |
| [style.css](style.css) | 全部样式 |
| [audio.js](audio.js) | 「哇」声合成引擎（Web Audio，无音频素材） |
| [main.js](main.js) | 物理（Verlet 绳）、Canvas 渲染、交互、多只管理 |

## 常见改动怎么下手

- **加新表情**：`main.js` 里的 `drawFace()`，往 switch 里加一个 case，再把 `MAX_TOYS` 和个性表（`LEN_K` / `OFF_K` / `SIZE_K` / `PITCH`）扩一位
- **调音色**：`audio.js` 的 `wah()`，共振峰扫频范围、AM 颗粒感频率、基频都有注释
- **调手感**：`main.js` 的 `stepToy()`（重力、阻尼）和 `updateHandle()`（自动甩转速）

## 规矩（只有三条）

1. **保持零依赖、零构建** —— 不引入框架、打包器和外部资源，双击 `index.html` 必须能玩
2. 改了 CSS/JS 记得把 `index.html` 里的 `?v=` 版本号 +1（防缓存）
3. PR 里说清楚改了什么，界面改动最好附截图或录屏

## 想不到改什么？这有现成的坑

- [ ] 更多表情 / 节日皮肤（春节红、中秋月）
- [ ] 新音色：青蛙呱呱、鸭子嘎嘎
- [ ] 全球哇声计数器（Cloudflare Workers）
- [ ] 转速排行榜 / 连击计分
- [ ] 英文界面切换
- [ ] 无障碍：键盘也能甩

有想法但不确定？开个 Issue 聊聊就行，别害羞 😄
