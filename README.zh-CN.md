<div align="center">

<img src="src/assets/brand/glyphlet-icon-light-vector.svg" alt="Glyphlet 徽标" width="76" />

# Glyphlet

**私密翻译，就在阅读之处。**

网页和文本在本机翻译。无需账号，无需翻译 API 密钥。

[![Status: Preview](https://img.shields.io/badge/status-preview-64748B?style=flat-square)](#安装)
[![Chrome 127+](https://img.shields.io/badge/Chrome-127%2B-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](docs/compatibility.md)
[![Firefox Desktop 149+](https://img.shields.io/badge/Firefox-149%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white)](docs/compatibility.md)
[![Translation: On device](https://img.shields.io/badge/translation-on_device-4D4CEB?style=flat-square)](#隐私与安全)

[English](README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · **简体中文**

翻译内容涵盖面向用户的部分。开发、检查命令和架构只在[英文 README](README.md)中提供。

</div>

## 在弹窗中翻译

选择语言对，输入或粘贴文本，即可对照阅读译文。对话方向改变时，交换语言即可。

<p align="center">
  <img src="docs/media/text-translation.gif" alt="Glyphlet 弹窗实拍：输入英文、得到西班牙文、交换语言，再把新的西班牙文句子翻译成英文" width="504" />
</p>

<p align="center">
  <sub>英文 → 西班牙文 → 英文 · 真实的本地翻译 · 最多 5000 个字符</sub>
</p>

## 翻译整页

就地翻译受支持的页面内容，保留受支持的链接和行内格式，再用**恢复原文**回到原始页面。

![把英文文章翻译成西班牙文并恢复原始页面](docs/media/page-translation.gif)

<details>
<summary>查看译后页面的静态截图</summary>

![从英文翻译成西班牙文的页面，旁边是 Glyphlet 的页面控制](docs/media/page-translation.png)

</details>

## 您的主题，您的空间

同样是紧凑的工作区，提供**跟随系统**、**浅色**和**深色**三种主题，可搜索的语言选择器和复制控件触手可及。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-dark.png" />
    <img src="docs/media/popup-light.png" alt="Glyphlet 紧凑的文本翻译器，按读者偏好的主题并排显示英文和西班牙文" width="460" />
  </picture>
</p>

<p align="center">
  <sub><a href="docs/media/popup-light.png">查看浅色</a> · <a href="docs/media/popup-dark.png">查看深色</a> · <a href="docs/media/README.md">关于截图</a></sub>
</p>

### 页面翻译触手可及

紧凑的**「翻译此页面？」**提示位于文本翻译器上方。打开它即可选择页面语言、开始翻译，并调整该站点的自动翻译和提示设置。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-offer-dark.png" />
    <img src="docs/media/popup-offer-light.png" alt="Glyphlet 文本翻译器，上方是紧凑的翻译页面提示和英文到西班牙文的方向" width="420" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-page-controls-dark.png" />
    <img src="docs/media/popup-page-controls-light.png" alt="展开的页面翻译控制：源语言和目标语言选择器、翻译页面操作、站点自动翻译和提示偏好" width="420" />
  </picture>
</p>

<p align="center">
  <sub>页面提示：<a href="docs/media/popup-offer-light.png">浅色</a> / <a href="docs/media/popup-offer-dark.png">深色</a> · 页面控制：<a href="docs/media/popup-page-controls-light.png">浅色</a> / <a href="docs/media/popup-page-controls-dark.png">深色</a></sub>
</p>

## 为日常阅读而设计

| 天生本地                                                                 | 熟悉的页面                                                   | 个人偏好                                                         |
| :----------------------------------------------------------------------- | :----------------------------------------------------------- | :--------------------------------------------------------------- |
| Bergamot 在您的设备上运行。已下载的语言资源会在之后的翻译中复用。        | 就地翻译，保留受支持的页面结构，需要时恢复原文。             | 保存语言对，自动翻译站点，并控制哪些站点和语言会提示翻译。       |

内置词典和您保存的短语可让整句或整段翻译保持一致。语言资源在首次翻译请求时下载；更改偏好不会触发下载。可用方向来自随附的目录，其中一些会经过中间语言。

界面默认跟随浏览器语言（英文、俄文、德文、西班牙文、法文、意大利文或简体中文），可在设置中更改；翻译语言在弹窗中单独选择。

---

## 安装

Glyphlet 处于预览阶段。请构建当前源码以试用本文档描述的版本。

**要求：** Node.js >= 22.15.0 和 pnpm 12.16.1，与 [package.json](package.json) 中固定的一致。请使用 pnpm 安装依赖并运行项目脚本。

```sh
git clone https://github.com/krchvl/glyphlet.git
cd glyphlet
pnpm install --frozen-lockfile
```

### Chrome / Chromium

```sh
pnpm build
```

1. 打开 `chrome://extensions` 并启用**开发者模式**。
2. 选择**加载已解压的扩展程序**，指向 `.output/chrome-mv3`。
3. 固定 Glyphlet，打开网页，并在弹窗中选择语言对。

### Firefox 桌面版

```sh
pnpm build:firefox
```

1. 打开 `about:debugging#/runtime/this-firefox`。
2. 选择**临时载入附加组件**，指向 `.output/firefox-mv3/manifest.json`。
3. 授予扩展访问您要翻译的页面的权限。

Firefox 的临时附加组件会在浏览器重启后移除。配置的最低版本为 Chrome 127 和 Firefox Desktop 149；运行细节和限制见[浏览器兼容性](docs/compatibility.md)。

生产构建会自动下载并通过哈希校验固定版本的引擎文件。首次下载某个语言对的资源同样需要网络连接。

## 隐私与安全

- **本地翻译：** 页面内容、输入的文本和词典短语都在您的设备上处理，不使用远程翻译 API。
- **经过校验的资源：** 语言数据从随附目录中配置的 Mozilla CDN 下载。安装时会校验文件大小和 SHA-256 哈希。可执行的引擎代码随扩展一同分发。
- **本地存储：** 偏好设置、最后输入的文本和最后一次成功的结果保存在 `storage.local`；语言文件和词典保存在 IndexedDB。隐私设置提供清除已保存文本和页面翻译选择的控制项。
- **显式的浏览器权限：** HTTP/HTTPS 主机访问用于页面翻译；框架导航使用 `webNavigation`。Chromium 另外使用离屏文档和一条仅针对该 CDN 的请求头规则。
- **不可信内容的处理：** 运行时消息会经过校验，翻译后的 HTML 采用严格的白名单，页面渲染保留原始 DOM 以便恢复。

实现细节见[安全模型](docs/security.md)、[浏览器权限](docs/compatibility.md)和[模型生命周期](docs/models.md)。

<details>
<summary>浏览器限制与当前范围</summary>

Glyphlet 目前翻译受支持的 HTML 页面内容和弹窗中输入的文本。浏览器内部页面、扩展商店和内置 PDF 查看器受限。无法安全重建时，复杂的页面区块可能保留原语言。

页面语言提示使用文档声明的语言。词典替换要求整段或整句明确匹配；较长句子和 HTML 片段中的部分词语不会被替换。

翻译质量、速度和存储占用取决于语言资源、硬件和页面结构。验证覆盖范围和后续工作见[项目状态](PROJECT_STATE.md)和[技术风险](docs/technical-risks.md)。

</details>

## 文档

[文档索引](docs/README.md) · [使用 Glyphlet](docs/usage.md)

[项目状态](PROJECT_STATE.md) · [架构](docs/architecture.md) · [浏览器支持](docs/compatibility.md) · [界面设计系统](docs/ui/design-system.md)

技术文档和 `docs/README.md` 使用英文撰写。

## 贡献与支持

[报告问题或提出新功能](https://github.com/krchvl/glyphlet/issues/new/choose)，或查看[拉取请求](https://github.com/krchvl/glyphlet/pulls)。报告问题时请附上浏览器版本、语言方向和最小复现步骤。请使用公开的或虚构的示例，而不要使用私密页面内容。

参与贡献前，请阅读 [AGENTS.md](AGENTS.md) 和相关文档。保持改动聚焦，为行为修复补充回归测试，并运行受影响浏览器目标对应的检查。

## 许可与署名

Glyphlet 自有应用代码采用 [MIT 许可](LICENSE)，文件中另有说明的除外。第三方组件保留各自的许可：Bergamot 和下载的 Mozilla 翻译模型采用 MPL-2.0；随附依赖中包含 MIT、Apache-2.0 和 OFL 许可的组件。

参见[第三方声明](THIRD_PARTY_NOTICES.md)、[许可文本](LICENSES/)和[许可要求](docs/license.md)。构建产物包含生成的依赖清单和随附依赖的完整许可文本。Glyphlet 与 Mozilla 无隶属关系，也未获其认可。
