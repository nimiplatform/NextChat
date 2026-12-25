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
