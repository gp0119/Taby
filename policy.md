# Taby Privacy Policy

This policy covers the Taby extensions for Chrome and Microsoft Edge and the Taby web app. You can organize sites without a Taby account. Your collections are stored in your browser by default.

## What Taby saves

- Taby stores spaces, collections, saved page titles and URLs, descriptions, tags and icons in a local database (IndexedDB). It also stores preferences and sync settings in browser storage.
- The extension reads open tab titles, URLs and icons to display and manage tabs. If you choose to import bookmarks, the extension reads your bookmark folders and saves the entries you select.
- When you configure sync, Taby saves provider settings and credentials, including access tokens or a WebDAV password, so it can reconnect. Where available, the extension also writes these values to [browser sync storage](https://developer.chrome.com/docs/extensions/reference/api/storage#property-sync). Depending on browser settings, your browser may sync them to other devices signed in to the same account.

## When Taby connects to other services

**Sync and backups.** If you enable sync, Taby sends your saved data, including eligible site icons, to the GitHub Gist, Gitee or WebDAV location you configure. The primary service handles uploads and downloads. Additional backup destinations receive copies. The extension can upload pending changes in the background while the browser is running. Taby uses your credentials to authenticate with each configured provider. Testing a WebDAV connection also contacts that server and may create a folder and a temporary test file.

**Site icons.** Even with sync off, loading an icon can contact the site that hosts it. Taby may also request an icon from Google’s favicon service using the site hostname, or send the icon URL to wsrv.nl for resizing. These services can receive your IP address with the request.

Taby does not use third-party analytics or advertising trackers. Each external service handles requests and stored files under its own policies.

## Extension permissions

- `tabs`, `activeTab` and `tabGroups` support working with open pages and managing tab groups.
- `contextMenus` lets you save the current page from its right-click menu.
- `favicon` lets Taby look up site icons in the browser cache.
- `storage` saves settings and sync state. `alarms` schedules background sync work.
- The optional `bookmarks` permission lets you browse and import bookmark folders after you grant access.
- Host access (`<all_urls>`) allows requests to sites such as icon hosts and the WebDAV server you specify, including self-hosted servers.

## Managing your data

Export the spaces you want to keep before clearing site data or removing the extension. Exported JSON files contain your saved sites. Keep them and your sync links private.

To withdraw access, revoke the tokens or app passwords you issued to Taby with each provider. Clearing local data does not delete remote copies. Delete those files and any backups directly from each service you used.

## Updates and contact

Changes to this policy will appear on this page. For questions, contact [ganpeng0119@gmail.com](mailto:ganpeng0119@gmail.com).
