# GitHub Gist 同步教程

Taby 把收藏保存在你账号下的一个 GitHub Gist 中。第一次使用时，在收藏最完整的设备上创建 Gist。其他设备填入同一个 `GistId` 就能接入。

> **已有 GitHub Gist？** 直接看[第 3 步](#connect)。手动下载会覆盖本地收藏。请先在 Taby 左侧栏点击「导出」，选中所有要保留的空间并保存 JSON 文件。

## 1. 创建 GitHub 访问令牌

1. 登录 GitHub，打开 [Tokens (classic)](https://github.com/settings/tokens)，依次选择 **Generate new token → Generate new token (classic)**。
2. 在 **Note** 填写方便识别的名称，例如 `Taby - Laptop`，并在 **Expiration** 选择有效期。
3. 在 **Select scopes** 中只勾选 [gist](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)。Taby 无需访问你的代码仓库。
4. 点击 **Generate token**，立即复制令牌并妥善保存。离开页面后，GitHub 不再显示完整令牌。

<details>
<summary>查看 GitHub 创建令牌的菜单位置</summary>

<img src="screenshots/step1.png" alt="在 Generate new token 下拉菜单中选择 Generate new token (classic)" width="720">

</details>

## 2. 在第一台设备上上传收藏

1. 打开 Taby，点击左侧栏的「同步」，在「主同步」中选择 **GitHub**。
2. 将令牌粘贴到 **AccessToken**。首次创建时将 **GistId** 留空，暂时不用勾选「备份同步」。
3. 点击「上传本地数据」。看到上传成功后，重新打开「同步」，复制自动填入的 **GistId**，供其他设备使用。

Taby 创建的 Gist 描述为 `Taby Backup`。根据 [GitHub 的可见性说明](https://docs.github.com/zh/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists)，拿到机密 Gist 链接的人也能查看内容。请勿公开链接、ID 或含有令牌的截图。

## <a id="connect"></a>3. 在其他设备上接入

1. 在第一台设备的「同步」中复制 **GistId**。如果原设备不在身边，登录 [GitHub Gist](https://gist.github.com/)，在自己的 Gist 中找到 `Taby Backup`，核对更新时间和 `spaces`、`cards` 等文件。从 `https://gist.github.com/用户名/GistId` 中只复制最后一段 ID。
2. 在新设备选择 **GitHub**，填入同一个 **GistId** 和有权读写该 Gist 的 **AccessToken**。可以按第 1 步为同一账号单独生成令牌。
3. 确认已备份新设备上需要保留的收藏，再点击「下载远程数据」并确认。下载完成后，检查空间和收藏集是否与第一台设备一致。

## 4. 验证同步和设置备份

在第一台设备添加一张测试卡片，保持两边的 Taby 页面可见。默认设置下，停止编辑后通常需要 3～5 分钟才能在另一台设备看到变化。

需要额外副本时，在「备份同步」勾选 [Gitee](gitee.md) 或 [WebDAV](webdav.md)，填好对应配置，点击「上传并更新备份」。备份只接收上传，其他设备仍应从 GitHub 下载。

## 常见问题

- **下载按钮不可用**。检查是否同时填了 AccessToken 和 GistId。令牌用来授权，ID 用来指定哪份收藏。
- **出现 401 或 403**。检查令牌是否过期、被撤销或缺少 `gist` 权限。更换令牌时保留原 GistId。
- **找到了多个 Taby Backup**。留空 GistId 再上传会创建新 Gist。先核对原设备保存的 ID，不确定时先导出各设备的收藏，避免覆盖。
