// ════════════════════════════════════════════════════════════
// Re Pan CRM — Bot de Telegram
// Carga ventas escritas en lenguaje natural directo a Supabase.
// Ej: "María 2 kilos pagó Mercado Pago 8500"
//
// Variables de entorno (cargar en Railway → Variables):
//   TELEGRAM_TOKEN   token de @BotFather
//   SUPABASE_URL     Project URL (Settings → API)
//   SUPABASE_KEY     anon public key
//   ALLOWED_CHAT_ID  (opcional) solo este chat puede cargar ventas
// ════════════════════════════════════════════════════════════
import TelegramBot from "node-telegram-bot-api";
import { createClient } from "@supabase/supabase-js";

const { TELEGRAM_TOKEN, SUPABASE_URL, SUPABASE_KEY, ALLOWED_CHAT_ID } = process.env;

if (!TELEGRAM_TOKEN || !SUPABASE_URL || !SUPABASE_KEY) {
  console.error("❌ Faltan variables: TELEGRAM_TOKEN, SUPABASE_URL y/o SUPABASE_KEY.");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const bot = new TelegramBot(TELEGRAM_TOKEN, { polling: true });

const PAGOS = ["Efectivo", "Mercado Pago", "Transferencia", "Fiado"];
const today = () => new Date().toISOString().slice(0, 10);

// ── Parser de lenguaje natural (mismo criterio que la app web) ──
function parseEntry(text, clientes) {
  const raw = text.trim();
  if (!raw) return null;
  const low = raw.toLowerCase();

  let pago = "Efectivo";
  if (/(fiado|debe|anota|despu[eé]s\s+paga)/.test(low)) pago = "Fiado";
  else if (/(mercado\s*pago|mercadopago|\bmp\b|m\.?p\.?)/.test(low)) pago = "Mercado Pago";
  else if (/(transfer|transferencia|cbu|alias)/.test(low)) pago = "Transferencia";
  else if (/(efectivo|cash|plata)/.test(low)) pago = "Efectivo";

  let kilos = null;
  const km = low.match(/(\d+(?:[.,]\d+)?)\s*(kg|kilo|kilos|k\b)/);
  if (km) kilos = parseFloat(km[1].replace(",", "."));

  let monto = null;
  const mm = low.match(/\$?\s*(\d{3,}(?:[.,]\d{3})*)/g);
  if (mm) {
    const cand = mm.map((s) => parseInt(s.replace(/[$.\s]/g, ""), 10)).filter((n) => n >= 100);
    monto = cand.length ? Math.max(...cand) : null;
  }

  let cliente = "";
  const known = clientes.find((c) => low.includes(c.toLowerCase()));
  if (known) cliente = known;
  else {
    const head = raw.split(/[,\d]/)[0].trim();
    cliente = head.replace(/\b(pag[oó]|fiado|kilos?|kg)\b/gi, "").trim();
    cliente = cliente.split(" ").slice(0, 2).join(" ");
  }
  if (cliente) cliente = cliente.charAt(0).toUpperCase() + cliente.slice(1);

  return { cliente, kilos, pago, monto, fecha: today() };
}

// ── Supabase helpers ──
async function getClientes() {
  const { data, error } = await supabase.from("clientes").select("nombre").order("nombre");
  if (error) throw error;
  return (data || []).map((r) => r.nombre);
}

async function ensureCliente(nombre) {
  if (!nombre) return;
  const { error } = await supabase
    .from("clientes")
    .upsert({ nombre }, { onConflict: "nombre", ignoreDuplicates: true });
  if (error) throw error;
}

async function addMov(mov) {
  await ensureCliente(mov.cliente);
  const { data, error } = await supabase
    .from("movimientos")
    .insert({
      cliente: mov.cliente,
      kilos: mov.kilos,
      pago: mov.pago,
      monto: mov.monto,
      fecha: mov.fecha,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ── Manejo de mensajes ──
bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();

  // Restricción opcional a un solo chat
  if (ALLOWED_CHAT_ID && String(chatId) !== String(ALLOWED_CHAT_ID)) return;

  if (!text) return;

  if (text === "/start") {
    bot.sendMessage(
      chatId,
      "🥖 *Re Pan* — cargá ventas escribiendo como hablás.\n\n" +
        "Ejemplo:\n`María 2 kilos pagó Mercado Pago 8500`\n\n" +
        "Yo lo guardo en la base y lo ven todos en la app.\n" +
        `_(Tu chat ID es ${chatId})_`,
      { parse_mode: "Markdown" }
    );
    return;
  }
  if (text.startsWith("/")) return; // ignorar otros comandos

  try {
    const clientes = await getClientes();
    const p = parseEntry(text, clientes);

    if (!p || !p.cliente) {
      bot.sendMessage(
        chatId,
        "🤔 No entendí el cliente. Probá así:\n`Nombre 2 kilos pagó efectivo 8500`",
        { parse_mode: "Markdown" }
      );
      return;
    }

    await addMov(p);

    const partes = [
      `👤 ${p.cliente}`,
      p.kilos ? `${p.kilos} kg` : null,
      p.pago,
      p.monto ? `$${p.monto.toLocaleString("es-AR")}` : null,
    ].filter(Boolean);

    bot.sendMessage(chatId, `✅ Cargado\n${partes.join(" · ")}`);
  } catch (e) {
    console.error("Error al cargar:", e);
    bot.sendMessage(chatId, "⚠️ No pude guardar la venta. Probá de nuevo en un momento.");
  }
});

bot.on("polling_error", (e) => console.error("polling_error:", e.message));

console.log("Bot Re Pan corriendo…");
