# NextChat 2.16.7 for Nimi

**Before upgrading the desktop app**, export your chats under **Settings → Local Data** and copy unsent drafts separately. If you shared the old profile, export only your own conversations from the chat menu. A full backup may contain other people's data.

- Desktop now keeps a separate local workspace for each Nimi account. Old chats and drafts without an account stay in place and will no longer appear. The update does not delete, automatically import or assign them to anyone. Only import a backup you have reviewed into your own account.
- On desktop and Web, switching workspaces closes old dialogs and cancels pending imports. If your chat history cannot be read, choose **Retry** to reopen it.

**升级桌面版前**，请在「设置」的「本地数据」中导出备份，并单独复制未发送的草稿。多人共用过旧版时，完整备份可能包含他人的数据，请从对话菜单单独导出自己的记录。

- 桌面版现在按 Nimi 账号分开保存本地数据。未关联账号的旧对话和草稿仍保留在原处，升级后不再显示。应用不会删除、自动导入或将它们分配给任何账号。请确认备份内容属于自己后，再导入自己的账号。
- 桌面版和网页版切换工作区时会关闭原来的弹窗并取消未完成的导入。若无法读取聊天记录，可选择「重试」重新打开。

# NextChat 2.16.6 for Nimi

- Publish dual-platform macOS and Windows desktop release.

# NextChat 2.16.5 for Nimi

- Export a conversation as a PNG even when the emoji and font services are unavailable. Download the image on a wide screen or open it to save on a phone.

# NextChat 2.16.4 for Nimi

- Connect directly to WebDAV or Upstash, or enter a trusted NextChat proxy. If a previous configuration has an empty proxy address, enter the address or turn off the proxy before syncing.
- Failed reads and writes no longer report a successful sync. The first confirmed backup now updates the last sync time.
- Upstash backups preserve whitespace across chunks. Backup contents are no longer logged.

# NextChat 2.16.3 for Nimi

- Chat now follows the active workspace across reconnects and stops using the previous session when access ends.

# NextChat 2.16.2 for Nimi

- Choose chat models in Nimi Center and adjust conversation settings in NextChat.
- Keep local history and unsent drafts separate for each authorized Web session.
- Stream attachments to the Runtime and keep the selected conversation in view.

This fork adapts the NextChat workspace for Nimi Desktop and Hosted Web. Its upstream baseline is NextChat commit `1d3dc331512929a4b1d3e82354e72acce33b5c7a`.
