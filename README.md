<div align="center">
  <a href="https://gettaby.noters.cn/">
    <img src="src/assets/icon.svg" alt="Taby" width="88" height="88">
  </a>
  <h1>Taby</h1>
  <p><strong>保存打开的标签页，按项目整理常用网站。</strong><br>
  Save open tabs and organize your favorite sites by project.</p>
  <p>
    <a href="https://gettaby.noters.cn/"><strong>官网</strong></a>
    ·
    <a href="https://gettaby.noters.cn/en/">English</a>
    ·
    <a href="https://taby.noters.cn/"><strong>打开网页版</strong></a>
    ·
    <a href="https://chromewebstore.google.com/detail/taby/iifpdfmdgnaogfbdlbmekdphicaaipod">安装 Chrome 扩展</a>
    ·
    <a href="https://microsoftedge.microsoft.com/addons/detail/lamdlnbjndcnmieiclablloigjidalbn">安装 Edge 扩展</a>
  </p>
</div>

Taby 是一款本地优先的标签页和网站收藏管理工具。无需注册，收藏默认保存在当前浏览器中。你可以在新标签页里整理网站，也可以用手机打开网页版。

<p align="center">
  <img src="screenshots/img1.png" alt="Taby 浅色界面，左侧切换空间，中间按收藏集展示网站，右侧列出打开的标签页" width="1000">
</p>

<details>
<summary>查看更多截图（深色主题、侧栏布局和空白空间）</summary>

<p align="center">
  <img src="screenshots/img5.png" alt="深色主题下的收藏集和标签页" width="1000">
  <img src="screenshots/img2.png" alt="收起两侧边栏，为收藏集留出更多空间" width="1000">
  <img src="screenshots/img3.png" alt="收起左侧空间列表，展开右侧标签页列表" width="1000">
  <img src="screenshots/img4.png" alt="尚未添加收藏集的工作空间" width="1000">
</p>

</details>

## 开始使用

- **在电脑上整理标签页**　安装 Chrome 或 Edge 扩展后，打开新标签页。可以一次保存整个窗口的标签页，也可以在网页上点右键，把当前页加入指定收藏集。
- **在手机上查看收藏**　打开[网页版](https://taby.noters.cn/)，无需安装。扩展和网页版各自保存数据，想让两边看到相同的收藏，可以配置同步。
- **迁移已有书签**　在扩展左侧选择「导入 → 从书签导入」，授权后选择文件夹。已有 Taby 或 Toby 备份的用户也可以直接导入 JSON 文件。

## 整理和查找网站

- **空间和收藏集**　用空间区分工作和个人收藏，再按项目建立收藏集。例如在「工作」空间里，把需求文档、设计稿和代码仓库放进同一个收藏集。
- **搜索和筛选**　按网站名称、网址或描述跨空间搜索，也可以用标签筛选。默认按 `Ctrl + F`（macOS 上按 `⌘ + F`）打开搜索。
- **批量管理**　拖动卡片调整顺序，或一次选中多个网站进行整理。
- **界面偏好**　支持中文和英文，可选择浅色、深色或跟随系统。

## 同步与备份

只在一台设备使用时，可以直接从左侧栏导出所选空间，保存为 JSON 文件。需要跨设备使用时，选择一个主同步服务，还可以把其他服务设为备份。

| 同步教程 | 需要准备 |
| --- | --- |
| [GitHub Gist](gist.md) | GitHub 账号和具有 `gist` 权限的访问令牌 |
| [Gitee](gitee.md) | Gitee 账号和具有 `gists` 权限的私人令牌 |
| [WebDAV](webdav.md) | 支持 WebDAV 的网盘或 NAS 地址，以及有读写权限的账号 |

首次配置时，先在收藏最完整的设备上上传。其他设备连接同一个 Gist ID 或 WebDAV 文件后，再下载数据。

> **手动下载会覆盖本地收藏。** 如果新设备上已有需要保留的网站，请先导出备份。

[查看同步和冲突处理流程](https://gettaby.noters.cn/SYNC/) · [常见问题](https://gettaby.noters.cn/#faq) · [隐私政策](https://gettaby.noters.cn/policy/)

## 本地开发

### 浏览器扩展和网页版

```bash
git clone https://github.com/gp0119/Taby.git
cd Taby
pnpm install --frozen-lockfile
```

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动扩展开发环境 |
| `pnpm dev:web` | 启动网页版开发环境 |
| `pnpm typecheck` | 检查 TypeScript 和 Vue 类型 |
| `pnpm test` | 运行单元测试 |
| `pnpm build:extension` | 构建扩展到 `dist/` |
| `pnpm build:web` | 构建网页版到 `dist-web/` |
| `pnpm build:all` | 同时构建扩展和网页版 |

### 产品官网

[官网](https://gettaby.noters.cn/)使用 Astro 独立构建，源码在 `website/`。使用 Node.js 24 和 pnpm 12，在仓库根目录运行以下命令。

```bash
pnpm --dir website install --frozen-lockfile
pnpm --dir website dev
```

运行 `pnpm --dir website build` 生成静态文件到 `website/dist/`，再运行 `pnpm --dir website check` 和 `pnpm --dir website test` 检查类型、页面和链接。

官网和 GitHub Pages 的规范网址、分享图和站点地图统一指向 `https://gettaby.noters.cn/`。GitHub Pages 的站内导航和静态资源保留 `/Taby/` 前缀。本地验证子路径部署时，构建和测试都设置 `PAGES_BASE_PATH=/Taby`。

## 反馈与贡献

欢迎[提交问题或建议](https://github.com/gp0119/Taby/issues/new)，也欢迎提交 Pull Request。报告问题时，请附上使用的版本、浏览器和复现步骤，并遮住截图中的令牌、密码和私人网址。

[更新日志](https://gettaby.noters.cn/CHANGELOG/) · [MIT 许可协议](https://opensource.org/license/mit)
