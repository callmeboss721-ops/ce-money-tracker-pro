import { logger } from './logger.js';

/**
 * Optional Serverless Cloud Persistence Layer for Vercel.
 * Automatically persists & hydrates all SQLite tables via Vercel KV / Upstash Redis REST API
 * when `KV_REST_API_URL` + `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`)
 * are configured in Vercel Environment Variables — zero extra npm packages required.
 */
const CLOUD_KEY = process.env.CLOUD_STATE_KEY || 'ce_money_tracker_pro_db_v1';

const TABLES = [
  {
    name: 'users',
    cols: ['id', 'telegram_id', 'first_name', 'last_name', 'username', 'photo_url', 'settings_json', 'pin_hash', 'usdt_rate', 'bot_prefs_json', 'created_at', 'updated_at'],
    pk: ['id'],
  },
  {
    name: 'wallets',
    cols: ['user_id', 'id', 'provider_code', 'grp', 'name', 'last4', 'initial_balance', 'currency', 'sort_order', 'deleted_at', 'created_at', 'updated_at'],
    pk: ['user_id', 'id'],
  },
  {
    name: 'categories',
    cols: ['user_id', 'id', 'type', 'name', 'icon', 'color', 'sort_order', 'is_default', 'deleted_at', 'created_at', 'updated_at'],
    pk: ['user_id', 'id'],
  },
  {
    name: 'slips',
    cols: ['user_id', 'id', 'mime_type', 'size_bytes', 'rel_path', 'orig_name', 'data_b64', 'created_at'],
    pk: ['user_id', 'id'],
  },
  {
    name: 'transactions',
    cols: [
      'user_id', 'id', 'type', 'amount', 'currency', 'fx_rate', 'amount_thb',
      'category_id', 'wallet_id', 'to_wallet_id', 'to_amount', 'fee',
      'channel', 'tx_date', 'reference', 'note', 'slip_id', 'tags_json',
      'deleted_at', 'created_at', 'updated_at',
    ],
    pk: ['user_id', 'id'],
  },
  {
    name: 'budgets',
    cols: ['user_id', 'id', 'category_id', 'amount', 'period', 'deleted_at', 'created_at', 'updated_at'],
    pk: ['user_id', 'id'],
  },
  {
    name: 'notifications',
    cols: ['user_id', 'id', 'title', 'body', 'is_read', 'created_at'],
    pk: ['user_id', 'id'],
  },
  {
    name: 'recurring_rules',
    cols: [
      'user_id', 'id', 'type', 'amount', 'currency', 'fx_rate', 'category_id',
      'wallet_id', 'to_wallet_id', 'channel', 'frequency', 'next_run_date',
      'reference', 'note', 'tags_json', 'active', 'deleted_at', 'created_at', 'updated_at',
    ],
    pk: ['user_id', 'id'],
  },
  {
    name: 'tx_history',
    cols: ['user_id', 'id', 'tx_id', 'action', 'summary', 'snapshot_json', 'changed_at'],
    pk: ['user_id', 'id'],
  },
];

function kvCredentials() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  if (!url || !token) return null;
  return { url, token };
}

export function isCloudConfigured() {
  return Boolean(kvCredentials());
}

let lastHydratedAt = 0;

export async function hydrateFromCloud(db, { force = false } = {}) {
  const creds = kvCredentials();
  if (!creds) return false;
  const now = Date.now();
  if (!force && lastHydratedAt > 0 && now - lastHydratedAt < 2500) return true;

  try {
    const res = await fetch(`${creds.url}/get/${encodeURIComponent(CLOUD_KEY)}`, {
      headers: { Authorization: `Bearer ${creds.token}` },
    });
    if (!res.ok) return false;
    const payload = await res.json().catch(() => null);
    if (!payload?.result) {
      lastHydratedAt = now;
      return true;
    }
    const snapshot = typeof payload.result === 'string' ? JSON.parse(payload.result) : payload.result;
    if (!snapshot?.tables) return false;

    db.exec('BEGIN');
    try {
      for (const t of TABLES) {
        const rows = snapshot.tables[t.name];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const placeholders = t.cols.map(() => '?').join(', ');
        const updateCols = t.cols.filter((c) => !t.pk.includes(c));
        const updateSet = updateCols.map((c) => `${c} = excluded.${c}`).join(', ');
        const stmt = db.prepare(
          `INSERT INTO ${t.name} (${t.cols.join(', ')}) VALUES (${placeholders})
           ON CONFLICT(${t.pk.join(', ')}) DO UPDATE SET ${updateSet}`,
        );
        for (const r of rows) {
          stmt.run(...t.cols.map((c) => (r[c] === undefined ? null : r[c])));
        }
      }
      db.exec('COMMIT');
      lastHydratedAt = now;
      return true;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } catch (err) {
    logger.warn(`Cloud KV hydrate warning: ${err.message}`);
    return false;
  }
}

export async function flushToCloud(db) {
  const creds = kvCredentials();
  if (!creds) return false;

  try {
    const tables = {};
    for (const t of TABLES) {
      tables[t.name] = db.prepare(`SELECT ${t.cols.join(', ')} FROM ${t.name}`).all();
    }
    const serialized = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), tables });
    const res = await fetch(`${creds.url}/set/${encodeURIComponent(CLOUD_KEY)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.token}`,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: serialized,
    });
    if (res.ok) lastHydratedAt = Date.now();
    return res.ok;
  } catch (err) {
    logger.warn(`Cloud KV flush warning: ${err.message}`);
    return false;
  }
}
