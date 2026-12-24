import {
  default as makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import pino from "pino";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTH_DIR = path.join(__dirname, "..", "auth");
const CONTACTS_FILE = path.join(__dirname, "..", "contacts.json");

let sock = null;
let readyResolve;
export const ready = new Promise((res) => (readyResolve = res));
let isReady = false;

// In-memory contact store, keyed by JID. Persisted to disk so it survives restarts.
const contacts = new Map();

function loadContactsFromDisk() {
  try {
    const raw = fs.readFileSync(CONTACTS_FILE, "utf-8");
    const arr = JSON.parse(raw);
    for (const c of arr) contacts.set(c.id, c);
    console.error(`[whatsapp] loaded ${contacts.size} contacts from disk cache.`);
  } catch {
    // no cache yet, that's fine
  }
}

let saveTimer = null;
function saveContactsToDisk() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFileSync(CONTACTS_FILE, JSON.stringify([...contacts.values()], null, 2));
  }, 1000); // debounce, since upserts can arrive in bursts
}

export function getContacts() {
  return [...contacts.values()];
}

export async function connectWhatsApp() {
  loadContactsFromDisk();
  console.error("[whatsapp] loading auth state...");
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  console.error("[whatsapp] fetching latest Baileys version...");
  const { version, isLatest } = await fetchLatestBaileysVersion();
  console.error(`[whatsapp] using WA version ${version.join(".")}, isLatest=${isLatest}`);

  sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: "silent" }),
    printQRInTerminal: false,
  });
  console.error("[whatsapp] socket created, waiting for connection.update events...");

  sock.ev.on("creds.update", saveCreds);

  // Contacts stream in as events over time — WhatsApp has no single "fetch all contacts" call.
  sock.ev.on("contacts.upsert", (list) => {
    for (const c of list) contacts.set(c.id, { id: c.id, name: c.name || c.notify || null, ...contacts.get(c.id) });
    console.error(`[whatsapp] contacts.upsert: +${list.length} (total cached: ${contacts.size})`);
    saveContactsToDisk();
  });

  sock.ev.on("contacts.update", (list) => {
    for (const c of list) {
      const existing = contacts.get(c.id) || { id: c.id };
      contacts.set(c.id, { ...existing, ...c, name: c.name || c.notify || existing.name || null });
    }
    saveContactsToDisk();
  });

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;
    console.error(`[whatsapp] connection.update: connection=${connection}, hasQr=${!!qr}`);

    if (qr) {
      // IMPORTANT: qrcode-terminal writes to stdout by default, which is reserved for
      // MCP JSON-RPC framing. We must capture it via a callback and print through
      // console.error (stderr) instead, or it corrupts the protocol stream.
      console.error("\nScan this QR code with WhatsApp (Linked Devices > Link a Device):\n");
      qrcode.generate(qr, { small: true }, (qrString) => {
        console.error(qrString);
      });
    }

    if (connection === "open") {
      isReady = true;
      console.error("WhatsApp connected.");
      readyResolve();
    }

    if (connection === "close") {
      isReady = false;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      console.error(`Connection closed (code ${statusCode}). Logged out: ${loggedOut}`);
      if (!loggedOut) {
        connectWhatsApp(); // reconnect
      } else {
        console.error("Session logged out. Delete the 'auth' folder and restart to re-link.");
      }
    }
  });

  return sock;
}

export function getSocket() {
  if (!sock) throw new Error("WhatsApp socket not initialized yet.");
  return sock;
}

export function isConnected() {
  return isReady;
}

// Normalizes a phone number (e.g. "+91 00000 00000" or "910000000000") into a WhatsApp JID.
export function numberToJid(number) {
  if (number.includes("@")) return number; // already a JID (user or group)
  const digits = number.replace(/[^0-9]/g, "");
  return `${digits}@s.whatsapp.net`;
}
