import { checkRateLimit } from "../_lib/rateLimit.js";

// Contador global de curtidas do Plinq.
//
// GET  /api/likes -> { total }
// POST /api/likes -> soma +1 e devolve { total }
//
// Cada clique em "Curtir" conta, mesmo que venha da mesma pessoa
// (decisão do titular). A trava por IP abaixo NÃO limita o total: ela só
// impede que um robô esgote a cota gratuita de gravações do D1 e derrube
// outras partes do app. Nenhum dado pessoal é gravado, só o número.

const RATE = { name: "likes", limit: 60, windowSec: 60 };

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS likes (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total INTEGER NOT NULL DEFAULT 0
)`;

const INCREMENT = `INSERT INTO likes (id, total) VALUES (1, 1)
  ON CONFLICT(id) DO UPDATE SET total = total + 1
  RETURNING total`;

const SELECT_TOTAL = "SELECT total FROM likes WHERE id = 1";

function db(env) {
  return env && env.PLINQ_BINDING ? env.PLINQ_BINDING : null;
}

async function ensureTable(database) {
  await database.prepare(CREATE_TABLE).run();
}

export async function onRequestGet({ env }) {
  const database = db(env);
  if (!database) return json({ error: "Contador indisponível." }, 503);

  try {
    await ensureTable(database);
    const row = await database.prepare(SELECT_TOTAL).first();
    return json({ total: row && typeof row.total === "number" ? row.total : 0 });
  } catch (error) {
    console.error("likes GET:", error);
    return json({ error: "Contador indisponível." }, 503);
  }
}

export async function onRequestPost({ request, env }) {
  const database = db(env);
  if (!database) return json({ error: "Contador indisponível." }, 503);

  const rate = await checkRateLimit(request, env, RATE);
  if (!rate.ok) {
    return json(
      { error: "Muitas curtidas seguidas. Aguarde um pouco." },
      429,
      { "Retry-After": String(rate.retryAfter) }
    );
  }

  try {
    await ensureTable(database);
    const row = await database.prepare(INCREMENT).first();
    return json({ total: row && typeof row.total === "number" ? row.total : 0 });
  } catch (error) {
    console.error("likes POST:", error);
    return json({ error: "Contador indisponível." }, 503);
  }
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}
