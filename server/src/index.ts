import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { authRouter, requireAuth, signedInUser } from './auth.js';
import { config } from './config.js';
import { db } from './db.js';
import { accountsRouter, journalRouter, ledgerRouter } from './routes/accounting.js';
import { bankingRouter } from './routes/banking.js';
import { borrowersRouter } from './routes/borrowers.js';
import { cashItemsRouter } from './routes/cashItems.js';
import { debtsRouter } from './routes/debts.js';
import { groupsRouter } from './routes/groups.js';
import { loanChangesRouter } from './routes/loanChanges.js';
import { loansRouter } from './routes/loans.js';
import { repaymentsRouter } from './routes/repayments.js';
import { reportsRouter } from './routes/reports.js';
import { rolesRouter } from './routes/roles.js';
import { settingsRouter } from './routes/settings.js';
import { staffRouter } from './routes/staff.js';
import { HttpError } from './validate.js';

const app = express();

app.use(cors({ origin: config.corsOrigins }));
app.use(express.json());

// Borrowers' details must not stay behind on a phone or a shared computer:
// "no-store" tells the browser never to save an API answer.
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Lets the app (and you) check that the API is running.
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Sign in, who am I, sign out (see auth.ts).
app.use('/api/auth', authRouter);

// The branches, for the branch picker in the top bar: the ones this person works in. With ?all=1
// every branch, for choosing where a loan or money goes to.
app.get('/api/branches', requireAuth, async (req, res) => {
  const [rows] = await db.query<RowDataPacket[]>('SELECT id, name FROM branches ORDER BY name');
  const { branchIds } = signedInUser(res);
  const mine = branchIds && req.query.all !== '1' ? rows.filter((branch) => branchIds.includes(branch.id)) : rows;
  res.json({ branches: mine });
});

app.use('/api/borrowers', borrowersRouter);
app.use('/api/groups', groupsRouter);
app.use('/api/loans', loansRouter);
app.use('/api/loans', loanChangesRouter); // gets the addresses that loansRouter doesn't have
app.use('/api/repayments', repaymentsRouter);
app.use('/api/cash-items', cashItemsRouter); // expenses and incomes
app.use('/api/debts', debtsRouter); // debtors and creditors
app.use('/api/banking', bankingRouter);
app.use('/api/accounts', accountsRouter);
app.use('/api/ledger', ledgerRouter); // cash book, bank statement, general ledger
app.use('/api/journal', journalRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/staff', staffRouter);
app.use('/api/roles', rolesRouter);
app.use('/api/settings', settingsRouter);

// An address under /api that doesn't exist: say so in the way the app understands.
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

// The web app itself, when it is there (on hosting; see webFolder in config.ts). The files in assets/
// get a new name whenever they change, so browsers may keep them for a year. Everything else, above
// all index.html, is asked for again every time: that is how a new version reaches people at once.
app.use(
  express.static(config.webFolder, {
    setHeaders: (res, path) => {
      const keep = /[\\/]assets[\\/]/.test(path);
      res.set('Cache-Control', keep ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }),
);

// Errors. HttpError (wrong input, not signed in, not found…) is sent as is.
// Anything unexpected (e.g. MySQL stopped) gets a short message, and the details are
// printed here in the server's terminal.
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  // e.g. the app sent broken JSON: express marks those errors with a 4xx status.
  const status = (error as { status?: unknown })?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: 'Invalid request' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'Server error, please try again' });
});

app.listen(config.port, (error) => {
  if (error) throw error;
  console.log(`API running at http://localhost:${config.port}`);
});
