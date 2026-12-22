import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Order } from "@/payway/check";

// PGlite is real Postgres that runs inside Node, so the demo needs no setup.
// The SQL below also works on your own Postgres. Keep it and swap the client.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS orders (
    tran_id    text PRIMARY KEY,
    user_id    text NOT NULL,
    plan_id    text NOT NULL,
    amount     numeric(12, 2) NOT NULL,
    currency   text NOT NULL,
    status     text NOT NULL DEFAULT 'pending',
    created_at timestamptz NOT NULL,
    paid_at    timestamptz
  );
  CREATE TABLE IF NOT EXISTS access (
    user_id text NOT NULL,
    plan_id text NOT NULL,
    until   timestamptz NOT NULL,
    PRIMARY KEY (user_id, plan_id)
  );
  CREATE TABLE IF NOT EXISTS receipts (
    tran_id text PRIMARY KEY REFERENCES orders,
    sent_at timestamptz
  );
`;

const ORDER = `
  tran_id AS "tranId", user_id AS "userId", plan_id AS "planId",
  amount::text AS amount, currency, status
`;

const PLANS: Record<string, { name: string; price: string }> = {
  starter: { name: "Starter", price: "29.00" },
  pro: { name: "Pro", price: "99.00" },
};

// Keep one database when Next.js reloads this file in dev.
const store = globalThis as { demoDb?: Promise<PGlite> };

function connect() {
  return (store.demoDb ??= (async () => {
    const pg = await PGlite.create(process.env.DEMO_DB ?? "./.data");
    await pg.exec(SCHEMA);
    return pg;
  })());
}

async function rows<T>(sql: string, params: unknown[] = []) {
  return (await (await connect()).query<T>(sql, params)).rows;
}

export const db = {
  plans: {
    async find(id: string) {
      return Object.hasOwn(PLANS, id) ? PLANS[id] : null;
    },
  },

  orders: {
    async create(order: Order & { createdAt: Date }) {
      const [created] = await rows<Order>(
        `INSERT INTO orders (tran_id, user_id, plan_id, amount, currency, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${ORDER}`,
        [
          order.tranId, order.userId, order.planId, order.amount,
          order.currency, order.status, order.createdAt,
        ],
      );
      return created;
    },

    async find(tranId: string) {
      const [order] = await rows<Order>(
        `SELECT ${ORDER} FROM orders WHERE tran_id = $1`,
        [tranId],
      );
      return order ?? null;
    },

    async findPending(age: { olderThanMinutes: number; newerThanHours: number }) {
      return rows<Order>(
        `SELECT ${ORDER} FROM orders
         WHERE status = 'pending'
           AND created_at <= now() - make_interval(mins => $1)
           AND created_at >= now() - make_interval(hours => $2)
         ORDER BY created_at`,
        [age.olderThanMinutes, age.newerThanHours],
      );
    },
  },

  access: {
    async find(userId: string) {
      return rows<{ planId: string; until: Date }>(
        `SELECT plan_id AS "planId", until FROM access
         WHERE user_id = $1 AND until > now() ORDER BY plan_id`,
        [userId],
      );
    },
  },

  async transaction(run: (tx: ReturnType<typeof inside>) => Promise<void>) {
    await (await connect()).transaction((tx) => run(inside(tx)));
  },
};

// The writes that must all succeed together, or not at all.
function inside(tx: Transaction) {
  return {
    orders: {
      async markPaid(tranId: string) {
        const result = await tx.query(
          `UPDATE orders SET status = 'paid', paid_at = now()
           WHERE tran_id = $1 AND status = 'pending'`,
          [tranId],
        );
        return result.affectedRows ?? 0;
      },
    },
    access: {
      async grant(userId: string, planId: string) {
        await tx.query(
          `INSERT INTO access (user_id, plan_id, until)
           VALUES ($1, $2, now() + interval '1 year')
           ON CONFLICT (user_id, plan_id)
           DO UPDATE SET until = greatest(access.until, now()) + interval '1 year'`,
          [userId, planId],
        );
      },
    },
    emails: {
      // A worker of yours reads this table and sends the emails.
      async queueReceipt(tranId: string) {
        await tx.query(`INSERT INTO receipts (tran_id) VALUES ($1)`, [tranId]);
      },
    },
  };
}
