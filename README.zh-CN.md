<div align="center">

# X Media Wheel Switcher

![Version](https://img.shields.io/badge/version-1.0.0-1d9bf0)
![License](https://img.shields.io/badge/license-MIT-green)
[![Latest Release](https://img.shields.io/github/v/release/dtotaku/x-media-wheel-switcher?label=release&color=1d9bf0)](https://github.com/dtotaku/x-media-wheel-switcher/releases/latest)

[English](README.md) | **简体中文**

在 **X (Twitter)** 网页版与浏览器应用（PWA）中，直接用鼠标滚轮切换多图帖子和大图弹窗，且不干扰正常刷信息流。

<p>
  <img src="docs/demo.gif" alt="X Media Wheel Switcher 演示" width="760" />
</p>

</div>

## 核心特点

- **纯滚轮操作**：无需组合快捷键，直接在多图卡片和大图模式下滚动切图。
- **不卡信息流**：连续刷推时自动放行；在第一张往上滚或最后一张往下滚 **两次** 即可切回滚动信息流。
- **幅度控制张数**：轻滚切 1 张，快滚/大幅滑可一次连翻多张。

## 目录结构

```text
x-media-wheel-switcher/
├── README.md                        # 英文说明文档
├── README.zh-CN.md                  # 简体中文说明文档
├── LICENSE
├── x-media-wheel-switcher.user.js   # 油猴脚本
└── extension/                       # Chrome / Edge 扩展目录（Manifest V3）
    ├── manifest.json
    ├── content.js
    ├── popup.html
    ├── popup.js
    └── icons/
        ├── icon16.png
        ├── icon48.png
        └── icon128.png
```

## 安装方式

### 方式一：油猴脚本（Tampermonkey / Violentmonkey）

1. 安装 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)。
2. Chrome / Edge 需在 `chrome://extensions/`（或 `edge://extensions/`）开启**开发者模式**，并进入 Tampermonkey **详情**开启**允许运行用户脚本**。
3. 点击 [一键安装脚本](https://raw.githubusercontent.com/dtotaku/x-media-wheel-switcher/main/x-media-wheel-switcher.user.js)，刷新 `x.com`（`Ctrl + F5`）即可生效。

### 方式二：Chrome / Edge 扩展插件

1. 前往 [Releases](https://github.com/dtotaku/x-media-wheel-switcher/releases/latest) 下载插件 `.zip` 包并解压（或克隆仓库使用 `extension/` 文件夹）。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启右上角**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择解压后的文件夹。
4. 刷新 `x.com`（`Ctrl + F5`），点击浏览器工具栏插件图标即可实时调整设置。

## 常用配置

扩展版可在工具栏弹窗直接调整，油猴版可修改脚本顶部 `CONFIG`：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `hintStyle` | `'rim'` | 提示样式：`'rim'`（贴边蓝框）、`'arrows'`（箭头光环）、`'none'`（关闭） |
| `edgeReleaseRolls` | `2` | 在首张/末张滚几次放行回信息流 |
| `edgeZoneOnly` | `false` | 仅图片左右 25% 边缘触发滚轮切图，中间始终刷流 |
| `smoothExtraDelta` | `240` | 平滑滚轮 / 触控板每多翻 1 张所需幅度 |
| `invertDirection` | `false` | 是否反转滚动方向 |

## 开源协议

[MIT](./LICENSE)
