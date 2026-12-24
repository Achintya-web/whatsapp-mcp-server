# WhatsApp MCP Server

A Node.js [MCP](https://modelcontextprotocol.io) server that lets Claude Desktop send and manage WhatsApp messages, using [Baileys](https://github.com/WhiskeySockets/Baileys).

> **My WhatsApp account was banned after I used this for campus event outreach.** Baileys is an unofficial client, which WhatsApp's terms don't allow, and sending to many people makes a ban more likely. Treat this as a learning project and don't link a number you need. For real outreach, use Meta's official [WhatsApp Business Platform](https://developers.facebook.com/docs/whatsapp) and message people who agreed to hear from you.

## Tools

| Tool | What it does |
|---|---|
| `connection_status` | Says whether WhatsApp is connected |
| `send_message` | Sends a text to a person or group |
| `send_bulk_message` | Sends the same text to a list, one at a time. The riskiest tool for your account |
| `check_number_on_whatsapp` | Checks whether a number has WhatsApp |
| `list_contacts` | Lists contacts synced so far |
| `list_chats` | Meant to list recent chats (see Known limits) |
| `get_group_participants` | Lists a group's members |
| `create_group` | Creates a group |

## Setup

```bash
npm install
npm start
```

Scan the QR code from **WhatsApp > Settings > Linked Devices**. Once it connects, stop it with `Ctrl+C`, then add this to Claude Desktop's config (`~/.config/Claude/claude_desktop_config.json` on Linux) and restart Claude Desktop:

```json
{
  "mcpServers": {
    "whatsapp": {
      "command": "node",
      "args": ["/absolute/path/to/whatsapp-mcp-server/src/index.js"]
    }
  }
}
```

**Never share the `auth/` folder or `contacts.json`.** `auth/` holds the keys to your WhatsApp session, and `contacts.json` holds other people's numbers. Both are in `.gitignore`.

## A bug worth knowing about

Claude Desktop kept showing `Unexpected token '█' is not valid JSON`. MCP servers talk to Claude over standard output, and the QR code was being printed there too, so Claude tried to read the QR code as a message. The fix was to send the QR code and all logs to standard error instead.

## Known limits

- The server only answers Claude after WhatsApp connects, so link your phone from a terminal first.
- `list_chats` finds nothing, because this version of Baileys doesn't keep a chat list on the connection.
- Contacts arrive gradually, so the list is incomplete at first.
