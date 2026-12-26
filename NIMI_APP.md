# NextChat

Start a conversation, attach an image or pick a prompt mask to give the assistant a role. Search past conversations, edit messages and export a transcript from the chat menu.

## First conversation

Sign in to Nimi and connect to your computer. Use the **Nimi** button at the edge of the window to choose a chat model. Start a new chat, type your question and send it. Image generation, read-aloud and live voice each need a model configured for that task. For image attachments, select a model that accepts images. Live voice needs a compatible realtime model and microphone access. Turn the microphone off to stop capture or close the voice panel to end the session.

## Your data

NextChat keeps chats, masks, settings and unsent drafts in this browser or desktop profile. Each Nimi account has a separate workspace. Guests share one guest workspace in the same profile, so avoid leaving private content there on a shared device. Development and installed desktop copies use separate profiles.

**Before upgrading from desktop 2.16.6 or earlier**, save the records you need. Old chats and drafts without an account stay in place. The update does not delete, import or assign them to any account. They will remain hidden even after you sign in. Clearing the NextChat workspace identifier that Nimi stores for your account also prevents the app from finding the corresponding local records automatically.

Choose **Settings → Local Data → Export** to back up conversations, prompts, masks and settings. Copy unsent drafts separately. If others used the old desktop profile, the backup may contain their data. Export your own conversations individually from the chat menu in that case. Only use **Import** to merge a backup after checking that its contents are yours and that you are signed in to the intended account. Back up before moving to another profile or clearing site data.

Sending a message sends its context and selected attachments to the model configured in Nimi. A cloud model receives the content it processes. Plugins send their arguments to the service you enable. Local MCP tools run on the computer hosting NextChat. Only enable commands and plugins you trust. Set up local servers on the desktop MCP page, then enable MCP in Settings to make the tools available in chat. Sharing a conversation sends the selected messages to ShareGPT.

To sync, enter your WebDAV or Upstash address and credentials in Settings. Sync merges chats, prompts, masks and settings with the backup on that service. Direct connections require cross-origin access. If you enable a NextChat proxy, enter a trusted proxy URL. It receives your credentials and backup.

## Help and license

For connection or model setup, open Nimi Home. Report NextChat issues on the [Nimi issue tracker](https://github.com/nimiplatform/nimi/issues). NextChat is distributed under the MIT license, copyright NextChat, with contributions from Yidadaa and the upstream community.
