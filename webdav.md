# WebDAV 同步教程

如果你的网盘、NAS 或自建服务支持 WebDAV，可以把收藏保存到指定的 JSON 文件。所有设备都需要能读写同一份文件。

> **已有同步文件？** 填好地址并测试连接后，按[第 3 步](#connect)接入。手动下载会覆盖本地收藏。请先在 Taby 左侧栏点击「导出」，选中所有要保留的空间并保存 JSON 文件。

## 1. 填写 WebDAV 地址

在 Taby 左侧栏点击「同步」，将「主同步」设为 **WebDAV**。协议选 `https`，默认端口留空。「WebDAV 地址」只填域名和服务路径，省略开头的 `https://`。如果服务商提供了账号专属地址，以账号页面显示的地址为准。

### 常用网盘怎么填

先确认账号已开通 WebDAV 读写权限。点击网盘名称可查看对应的设置说明。

| 网盘 | WebDAV 地址和登录信息 |
| --- | --- |
| [坚果云](https://help.jianguoyun.com/?p=2064) | `dav.jianguoyun.com/dav`<br>用户名填坚果云账号。进入「账户信息 → 安全选项 → 第三方应用管理」，为 Taby 生成应用密码。 |
| [123 云盘](https://www.weibo.com/ttarticle/p/show?id=2309405214103219339373) | `webdav.123pan.cn/webdav`<br>在「工具中心 → 第三方挂载」添加应用，给指定文件夹授予**读写**权限。使用页面显示的账号和应用密码。 |
| [InfiniCLOUD](https://infini-cloud.net/en/clients_WinSCP.html) | `sample.infini-cloud.net/dav`<br>上面是示例。在 My Page 开启 Apps Connection，按你的 WebDAV Connection URL 填写。用户名填 User ID，密码填 Apps Password。 |
| [Koofr](https://koofr.eu/help/koofr_with_webdav/how-do-i-connect-a-service-to-koofr-through-webdav/) | `app.koofr.net/dav/Koofr`<br>用户名填注册邮箱，密码填为 Taby 生成的应用专用密码。保留路径中大写的 `K`。 |
| [Yandex Disk](https://www.yandex.com/support/yandex-360/customers/disk/web/en/webdav) | `webdav.yandex.ru`<br>用户名填 Yandex 用户名。在 Yandex ID 的应用密码设置中选择 WebDAV，生成专用密码。 |

### 文件夹和文件名怎么填

首次使用可将「文件夹」填为 `Taby`，「文件名」保留默认的 `taby-sync.json`。例如，坚果云的完整文件地址会是 `https://dav.jianguoyun.com/dav/Taby/taby-sync.json`。

如果授权目录已经是存放收藏的文件夹，可以把「文件夹」留空。接入已有同步文件时，按原设备填写，避免重复拼接目录。

### NAS 和自建服务

- **[Nextcloud](https://docs.nextcloud.com/server/latest/user_manual/en/files/access_webdav.html)**。从「文件」设置中复制 WebDAV 地址。例如 `https://cloud.example.com/remote.php/dav/files/alex/`，地址栏填 `cloud.example.com/remote.php/dav/files/alex`，用户名填 `alex`，密码填应用专用密码。请替换域名和用户 ID，保留实际部署路径。
- **[群晖 Synology](https://kb.synology.com/en-global/DSM/help/WebDAVServer/webdav_server)**。在 WebDAV Server 中启用 HTTPS。假设 NAS 域名是 `nas.example.com`，共享文件夹是 `backup`，则地址填 `nas.example.com/backup`，端口填 `5006`（默认 HTTPS 端口）。使用对该共享文件夹有读写权限的 NAS 账号和密码。如果自定义了端口，填写实际连接端口。

## 2. 测试连接并首次上传

1. 点击「测试连接」。Taby 会按需创建文件夹，写入一个临时测试文件，尝试删除它，再检查目录。测试通过只表示连接检查完成，还没有同步收藏。
2. 确认目标文件名没有被其他数据占用。在收藏最完整的设备上点击「上传本地数据」。
3. 看到上传成功后，在网盘或 NAS 中确认文件已生成。记下地址、端口、文件夹和文件名。

如果提示远端数据格式异常，请先取消操作，核对文件路径。需要新建同步文件时，换一个未使用的文件名，避免覆盖原文件。

## <a id="connect"></a>3. 在其他设备上接入

1. 选择 **WebDAV**，填入相同的服务地址、端口、文件夹和文件名，并使用能访问该文件的凭据。
2. 测试连接后，确认已导出新设备上需要保留的收藏，再点击「下载远程数据」并确认。
3. 核对空间和收藏集。在一台设备添加测试卡片，保持两边的 Taby 页面可见。默认设置下，停止编辑后通常需要 3～5 分钟才能在另一台设备看到变化。

## 4. 设置额外备份

在「备份同步」勾选 [GitHub](gist.md) 或 [Gitee](gitee.md)，填写对应令牌，点击「上传并更新备份」。备份只接收上传，其他设备仍从 WebDAV 下载。

如果 WebDAV 只用来备份，保留原来的主同步服务，在「备份同步」中勾选 WebDAV。请指定独立文件，避免与其他同步任务共用同一个文件。

## 常见问题

- **出现 401 或 403**。检查用户名、应用密码和目标目录的读写权限。开启双重验证的服务可能要求使用应用专用密码。
- **测试成功，下载却提示 404**。测试连接不会创建正式同步文件。检查第一台设备是否已上传，再核对文件夹、文件名大小写和路径中是否重复填写了目录。
- **网页版报跨域错误**。请让服务器管理员检查 [CORS 设置](https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Guides/CORS)，允许实际使用的 Taby 网页来源。官方网页版的来源为 `https://taby.noters.cn`。还要检查代理是否放行预检请求和 WebDAV 所需的方法。
- **出现 405 或无法创建文件夹**。确认使用的是 WebDAV 服务地址，检查服务器或代理是否支持 `PROPFIND`、`MKCOL`、`GET`、`PUT` 和 `DELETE`。如果只有创建目录受限，可先手动建好目录再测试。
