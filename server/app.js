
import express from 'express';
import cors from 'cors';
import { randomBytes } from 'node:crypto';
import { split, settle } from './money.js';

export function makeApp(db, getUser) {
  const app = express();

  app.use(cors(), express.json());

  const rows = async (sql, args) =>
    (await db.query(sql, args)).rows;

  const fail = (status, message) =>
    Object.assign(new Error(message), { status });

  // Convert rupees into integer paise
  const toPaise = (rupees, allowZero = false) => {
    const value = Number(rupees);

    if (
      !Number.isFinite(value) ||
      (allowZero ? value < 0 : value <= 0) ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.000001
    ) {
      throw fail(400, 'Enter a valid amount in rupees (maximum 2 decimal places)');
    }

    const paise = Math.round(value * 100);

    if (paise > 2147483647) {
      throw fail(400, 'Amount is too large');
    }

    return paise;
  };

  // Convert integer paise into rupees
  const toRupees = (paise) =>
    Number((Number(paise) / 100).toFixed(2));

  // Convert percentage into basis points
  // Example: 40% = 4000
  const toBasisPoints = (percentage) => {
    const value = Number(percentage);

    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > 100 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.000001
    ) {
      throw fail(400, 'Enter a valid percentage');
    }

    return Math.round(value * 100);
  };

  // Execute database operations safely as one transaction
  const transaction = async (work) => {
    const client = await db.connect();

    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };

  // 1. Authenticate every request
  app.use(async (req, res, next) => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const user = token && await getUser(token);

    if (!user) throw fail(401, 'Please log in');

    await db.query(
      `insert into users (id, email, name)
       values ($1, $2, $3)
       on conflict (id) do nothing`,
      [user.id, user.email, user.email.split('@')[0]]
    );

    req.userId = user.id;
    next();
  });

  // 2. Get all groups belonging to the logged-in user
  app.get('/groups', async (req, res) => {
    res.json(await rows(
      `select g.*
       from groups g
       join group_members m on m.group_id = g.id
       where m.user_id = $1
       order by g.id`,
      [req.userId]
    ));
  });

  // Add a member to a group
  const addMember = (gid, uid) => db.query(
    `insert into group_members (group_id, user_id)
     values ($1, $2)
     on conflict do nothing`,
    [gid, uid]
  );

  // 3. Create a group
  app.post('/groups', async (req, res) => {
    const name = String(req.body.name || '').trim();

    if (!name) throw fail(400, 'Group name is required');

    const code = randomBytes(4).toString('hex');

    const [group] = await rows(
      `insert into groups (name, code, created_by)
       values ($1, $2, $3)
       returning *`,
      [name, code, req.userId]
    );

    await addMember(group.id, req.userId);

    res.json(group);
  });

  // 4. Join a group using an invite code
  app.post('/join', async (req, res) => {
    const code = String(req.body.code || '').trim();

    if (!code) throw fail(400, 'Invite code is required');

    const [group] = await rows(
      'select * from groups where code = $1',
      [code]
    );

    if (!group) throw fail(404, 'Wrong invite code');

    await addMember(group.id, req.userId);

    res.json(group);
  });

  // Get all members of a group
  const members = (gid) => rows(
    `select u.id, u.name
     from users u
     join group_members m on m.user_id = u.id
     where m.group_id = $1
     order by u.name`,
    [gid]
  );

  // 5. Check whether the logged-in user belongs to a group
  const memberOnly = async (req, res, next) => {
    req.gid = Number(req.params.gid);

    if (!Number.isInteger(req.gid) || req.gid <= 0) {
      throw fail(400, 'Invalid group ID');
    }

    req.members = await members(req.gid);

    if (!req.members.some((m) => m.id === req.userId)) {
      throw fail(403, 'You are not a member of this group');
    }

    next();
  };

  const isMember = (groupMembers, id) =>
    groupMembers.some((m) => m.id === id);

  // Prepare split information for money.js
  const prepareParts = (type, parts, groupMembers) => {
    if (!Array.isArray(parts) || parts.length === 0) {
      throw fail(400, 'Select at least one member for the split');
    }

    const ids = parts.map((part) => part.user_id);

    if (new Set(ids).size !== ids.length) {
      throw fail(400, 'A member cannot appear twice in a split');
    }

    return parts.map((part) => {
      if (!part.user_id || !isMember(groupMembers, part.user_id)) {
        throw fail(400, 'Invalid group member in split');
      }

      if (type === 'equal') {
        return { user_id: part.user_id };
      }

      if (type === 'exact') {
        return {
          user_id: part.user_id,
          value: toPaise(part.value, true),
        };
      }

      if (type === 'percentage') {
        return {
          user_id: part.user_id,
          value: toBasisPoints(part.value),
        };
      }

      throw fail(400, 'Invalid split type');
    });
  };

  // Save an expense and its splits
  const saveExpense = async (
    client, data, gid, userId, groupMembers, existingId = null
  ) => {
    const description = String(data.description || '').trim();
    const amount = toPaise(data.amount);
    const type = data.split_type;

    if (!description) {
      throw fail(400, 'Expense description is required');
    }

    if (!['equal', 'exact', 'percentage'].includes(type)) {
      throw fail(400, 'Invalid split type');
    }

    if (!data.paid_by || !isMember(groupMembers, data.paid_by)) {
      throw fail(400, 'Payer must be a member of this group');
    }

    const parts = prepareParts(type, data.parts, groupMembers);
    const calculatedSplits = split(amount, type, parts);

    let expense;

    if (existingId) {
      const [updated] = (await client.query(
        `update expenses
         set description = $1, amount = $2,
             paid_by = $3, split_type = $4
         where id = $5 and group_id = $6
         returning *`,
        [description, amount, data.paid_by, type, existingId, gid]
      )).rows;

      if (!updated) throw fail(404, 'Expense not found');

      expense = updated;

      await client.query(
        'delete from splits where expense_id = $1',
        [existingId]
      );
    } else {
      const [created] = (await client.query(
        `insert into expenses
         (group_id, paid_by, description, amount, split_type)
         values ($1, $2, $3, $4, $5)
         returning *`,
        [gid, data.paid_by, description, amount, type]
      )).rows;

      expense = created;
    }

    for (const item of calculatedSplits) {
      await client.query(
        `insert into splits (expense_id, user_id, share, input)
         values ($1, $2, $3, $4)`,
        [expense.id, item.user_id, item.share, item.input]
      );
    }

    return {
      ...expense,
      amount: toRupees(expense.amount),
      splits: calculatedSplits.map((item) => ({
        ...item,
        share: toRupees(item.share),
        input: type === 'exact'
          ? toRupees(item.input)
          : type === 'percentage'
            ? item.input / 100
            : 0,
      })),
    };
  };

  // 6. Get group details and calculate balances
  app.get('/groups/:gid', memberOnly, async (req, res) => {
    const gid = req.gid;

    const expenses = await rows(
      'select * from expenses where group_id = $1 order by id desc',
      [gid]
    );

    const splits = await rows(
      `select s.*
       from splits s
       join expenses e on e.id = s.expense_id
       where e.group_id = $1`,
      [gid]
    );

    const settlements = await rows(
      'select * from settlements where group_id = $1',
      [gid]
    );

    // Positive = should receive money
    // Negative = owes money
    const net = Object.fromEntries(
      req.members.map((m) => [m.id, 0])
    );

    for (const expense of expenses) {
      net[expense.paid_by] += Number(expense.amount);
    }

    for (const item of splits) {
      net[item.user_id] -= Number(item.share);
    }

    for (const item of settlements) {
      net[item.from_user] += Number(item.amount);
      net[item.to_user] -= Number(item.amount);
    }

    const expenseDetails = expenses.map((expense) => ({
      ...expense,
      amount: toRupees(expense.amount),

      splits: splits
        .filter((item) => item.expense_id === expense.id)
        .map((item) => ({
          ...item,
          share: toRupees(item.share),
          input: expense.split_type === 'exact'
            ? toRupees(item.input)
            : expense.split_type === 'percentage'
              ? Number(item.input) / 100
              : 0,
        })),
    }));

    res.json({
      members: req.members,
      expenses: expenseDetails,

      settlements: settlements.map((item) => ({
        ...item,
        amount: toRupees(item.amount),
      })),

      net: Object.fromEntries(
        Object.entries(net).map(([id, amount]) => [
          id,
          toRupees(amount),
        ])
      ),

      plan: settle(net).map((item) => ({
        from: item.from,
        to: item.to,
        amount: toRupees(item.amount),
      })),
    });
  });

  // 7. Create an expense
  app.post('/groups/:gid/expenses', memberOnly, async (req, res) => {
    const expense = await transaction((client) =>
      saveExpense(
        client, req.body, req.gid, req.userId, req.members
      )
    );

    res.json(expense);
  });

  // 8. Edit an expense
  app.put('/groups/:gid/expenses/:eid', memberOnly, async (req, res) => {
    const eid = Number(req.params.eid);

    if (!Number.isInteger(eid) || eid <= 0) {
      throw fail(400, 'Invalid expense ID');
    }

    const expense = await transaction((client) =>
      saveExpense(
        client, req.body, req.gid, req.userId, req.members, eid
      )
    );

    res.json(expense);
  });

  // 9. Delete an expense
  app.delete('/groups/:gid/expenses/:eid', memberOnly, async (req, res) => {
    const eid = Number(req.params.eid);

    if (!Number.isInteger(eid) || eid <= 0) {
      throw fail(400, 'Invalid expense ID');
    }

    const result = await db.query(
      `delete from expenses
       where id = $1 and group_id = $2
       returning id`,
      [eid, req.gid]
    );

    if (!result.rows.length) {
      throw fail(404, 'Expense not found');
    }

    res.json({ message: 'Expense deleted successfully' });
  });

  // 10. Record a settlement
  app.post('/groups/:gid/settlements', memberOnly, async (req, res) => {
    const { from_user, to_user } = req.body;
    const amount = toPaise(req.body.amount);

    if (
      !isMember(req.members, from_user) ||
      !isMember(req.members, to_user) ||
      from_user === to_user
    ) {
      throw fail(400, 'Invalid settlement members');
    }

    const [settlement] = await rows(
      `insert into settlements
       (group_id, from_user, to_user, amount)
       values ($1, $2, $3, $4)
       returning *`,
      [req.gid, from_user, to_user, amount]
    );

    res.json({
      ...settlement,
      amount: toRupees(settlement.amount),
    });
  });

  // 11. Handle errors
  app.use((err, req, res, next) => {
    if (!err.status) console.error(err);

    res.status(err.status || 500).json({
      error: err.status ? err.message : 'Server error',
    });
  });

  return app;
}
