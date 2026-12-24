import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  connectWhatsApp,
  getSocket,
  ready,
  isConnected,
  numberToJid,
  getContacts,
} from "./whatsapp.js";

const server = new Server(
  { name: "whatsapp-mcp-server", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

const TOOLS = [
  {
    name: "send_message",
    description:
      "Send a text message to a WhatsApp contact or group. Accepts a phone number (with country code, e.g. +91 00000 00000) or a raw JID.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Phone number (with country code) or JID" },
        message: { type: "string", description: "Text message to send" },
      },
      required: ["to", "message"],
    },
  },
  {
    name: "send_bulk_message",
    description:
      "Send the same text message to a list of phone numbers or JIDs, one by one with a short delay between sends.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "List of phone numbers or JIDs" },
        message: { type: "string", description: "Text message to send to everyone in the list" },
        delay_ms: { type: "number", description: "Delay between messages in ms (default 1500)" },
      },
      required: ["to", "message"],
    },
  },
  {
    name: "check_number_on_whatsapp",
    description: "Check whether a phone number has an active WhatsApp account.",
    inputSchema: {
      type: "object",
      properties: { number: { type: "string" } },
      required: ["number"],
    },
  },
  {
    name: "list_contacts",
    description:
      "List WhatsApp contacts synced so far (name + number). Contacts stream in gradually after connecting and are cached to disk, so this list grows over time — it may be incomplete right after first linking.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Optional: filter by name/number substring" },
      },
    },
  },
  {
    name: "list_chats",
    description: "List recent chats (contacts and groups) known to this WhatsApp session.",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
  {
    name: "get_group_participants",
    description: "Get the list of participants (name, number, admin status) of a WhatsApp group.",
    inputSchema: {
      type: "object",
      properties: { group_jid: { type: "string", description: "Group JID, ends in @g.us" } },
      required: ["group_jid"],
    },
  },
  {
    name: "create_group",
    description: "Create a new WhatsApp group with the given name and initial member phone numbers.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        participants: { type: "array", items: { type: "string" }, description: "Phone numbers to add" },
      },
      required: ["name", "participants"],
    },
  },
  {
    name: "connection_status",
    description: "Check whether the WhatsApp session is connected and ready to send messages.",
    inputSchema: { type: "object", properties: {} },
  },
];

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name !== "connection_status" && !isConnected()) {
    return {
      content: [
        {
          type: "text",
          text: "WhatsApp is not connected yet. Check the server's terminal for a QR code to scan, or wait a moment and retry.",
        },
      ],
      isError: true,
    };
  }

  try {
    switch (name) {
      case "connection_status": {
        return {
          content: [{ type: "text", text: isConnected() ? "Connected." : "Not connected — scan the QR code shown in the server terminal." }],
        };
      }

      case "send_message": {
        const sock = getSocket();
        const jid = numberToJid(args.to);
        await sock.sendMessage(jid, { text: args.message });
        return { content: [{ type: "text", text: `Message sent to ${args.to}.` }] };
      }

      case "send_bulk_message": {
        const sock = getSocket();
        const delay = args.delay_ms ?? 1500;
        const results = [];
        for (const num of args.to) {
          try {
            const jid = numberToJid(num);
            await sock.sendMessage(jid, { text: args.message });
            results.push(`✅ ${num}`);
          } catch (e) {
            results.push(`❌ ${num}: ${e.message}`);
          }
          await new Promise((r) => setTimeout(r, delay));
        }
        return { content: [{ type: "text", text: `Bulk send complete:\n${results.join("\n")}` }] };
      }

      case "check_number_on_whatsapp": {
        const sock = getSocket();
        const digits = args.number.replace(/[^0-9]/g, "");
        const [result] = await sock.onWhatsApp(digits);
        return {
          content: [
            {
              type: "text",
              text: result?.exists
                ? `${args.number} is on WhatsApp (jid: ${result.jid}).`
                : `${args.number} does not appear to be on WhatsApp.`,
            },
          ],
        };
      }

      case "list_contacts": {
        let list = getContacts();
        if (args?.search) {
          const q = args.search.toLowerCase();
          list = list.filter(
            (c) => (c.name || "").toLowerCase().includes(q) || c.id.includes(q)
          );
        }
        if (!list.length) {
          return {
            content: [
              {
                type: "text",
                text: "No contacts cached yet. They sync in gradually after connecting — try again in a bit, or after sending/receiving a few messages.",
              },
            ],
          };
        }
        const text = list
          .map((c) => `${c.name || "(no name)"} — ${c.id.split("@")[0]}`)
          .join("\n");
        return { content: [{ type: "text", text: `${list.length} contact(s):\n${text}` }] };
      }

      case "list_chats": {
        const sock = getSocket();
        const chats = Object.values(sock.chats ?? {}).slice(0, args.limit ?? 50);
        const text = chats.length
          ? chats.map((c) => `${c.name || c.id}`).join("\n")
          : "No chats cached yet — chats populate as messages sync in. Try again shortly after connecting.";
        return { content: [{ type: "text", text }] };
      }

      case "get_group_participants": {
        const sock = getSocket();
        const metadata = await sock.groupMetadata(args.group_jid);
        const text = metadata.participants
          .map((p) => `${p.id.split("@")[0]}${p.admin ? ` (${p.admin})` : ""}`)
          .join("\n");
        return { content: [{ type: "text", text: `${metadata.subject} (${metadata.participants.length} members):\n${text}` }] };
      }

      case "create_group": {
        const sock = getSocket();
        const jids = args.participants.map(numberToJid);
        const group = await sock.groupCreate(args.name, jids);
        return { content: [{ type: "text", text: `Group "${args.name}" created: ${group.id}` }] };
      }

      default:
        return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
    }
  } catch (err) {
    return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
  }
});

async function main() {
  connectWhatsApp().catch((e) => console.error("WhatsApp connection error:", e));
  await ready; // wait for QR scan + connection before serving MCP requests fully
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("WhatsApp MCP server running on stdio.");
}

main();
