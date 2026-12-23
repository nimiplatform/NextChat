# NextChat

Start a conversation, attach an image or pick a prompt mask to give the assistant a role. Search past conversations, edit messages and export a transcript from the chat menu.

## First conversation

Sign in to Nimi and connect to your computer. Use the **Nimi** button at the edge of the window to choose a chat model. Start a new chat, type your question and send it. Image generation, read-aloud and live voice each need a model configured for that task. For image attachments, select a model that accepts images. Live voice needs a compatible realtime model and microphone access. Turn the microphone off to stop capture or close the voice panel to end the session.

## Your data

NextChat keeps chat history, masks and settings in this browser or desktop profile. An unfinished message can also be saved in local storage. Development and installed desktop copies use separate profiles. Use Settings to export a backup before moving to another profile or clearing site data. A workspace backup includes conversations, prompts, masks and settings. Review its contents before sharing it.

Sending a message sends its context and selected attachments to the model configured in Nimi. A cloud model receives the content it processes. Plugins send their arguments to the service you enable. Local MCP tools run on the computer hosting NextChat. Only enable commands and plugins you trust. Set up local servers on the desktop MCP page, then enable MCP in Settings to make the tools available in chat. Sharing a conversation sends the selected messages to ShareGPT.

To sync, enter your WebDAV or Upstash address and credentials in Settings. Sync merges chats, prompts, masks and settings with the backup on that service. Direct connections require cross-origin access. If you enable a NextChat proxy, enter a trusted proxy URL. It receives your credentials and backup.

## Help and license

For connection or model setup, open Nimi Home. Report NextChat issues at [the project repository](https://github.com/nimiplatform/NextChat/issues). NextChat is distributed under the MIT license, copyright NextChat, with contributions from Yidadaa and the upstream community.
