// Sets up the database in one go. It runs by itself when the app starts on Hostinger (server.js in the
// ZIP), and on your computer with:  npm run db:setup
//   1. creates the database (if it doesn't exist yet)
//   2. upgrades tables made by an older version of schema.sql (see below)
//   3. creates the tables from database/schema.sql
//   4. adds columns that older tables don't have yet (for groups, repayments, staff and settings)
//   5. creates the roles "Administrator" and "Staff", and the first admin user from
//      ADMIN_USERNAME / ADMIN_PASSWORD (server/.env, or Hostinger's Environment variables)
//   6. creates the first branch, "MAIN BRANCH", and the loan products "CASH LOAN" and "GROUP LOAN"
//   7. creates the chart of accounts the books start with
// Safe to run again: it skips anything that already exists and never changes an existing password.

import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { config } from './config.js';
import { STAFF_PERMISSIONS } from './permissions.js';

// Something the person running it can fix; the message says what.
export class SetupError extends Error {}

// `log` receives one line per step ("✓ Tables").
export async function setupDatabase(log: (line: string) => void = console.log): Promise<void> {
  const adminUsername = process.env.ADMIN_USERNAME?.trim() || 'admin';
  const adminPassword = process.env.ADMIN_PASSWORD ?? '';
  const databaseName = config.db.database;

  // The name goes straight into SQL below, so only allow letters, numbers and underscores.
  if (!/^\w+$/.test(databaseName)) {
    throw new SetupError(`The database name "${databaseName}" may only contain letters, numbers and underscores.`);
  }

  // Connect to the MySQL server itself, not to a database yet (it may not exist).
  const connection = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: true, // schema.sql can contain several statements
  });

  try {
    // 1. The database.
    try {
      await connection.query(
        `CREATE DATABASE IF NOT EXISTS \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      );
    } catch {
      // Shared hosting often doesn't allow this: there you create the database in the control panel.
      log(`Could not create database "${databaseName}" (on hosting, create it in the control panel). Using it as it is.`);
    }
    await connection.query(`USE \`${databaseName}\``);
    log(`✓ Database "${databaseName}"`);

    // 2. Upgrade. The first version of the loans table had a "loan_type" text column and none of
    //    the approval/disbursal columns. "CREATE TABLE IF NOT EXISTS" never changes a table that is
    //    already there, so old loan tables are removed here and step 3 makes them again in the new
    //    shape. This only happens while they are still empty, so no money history can be lost.
    const [oldLoanColumn] = await connection.query<RowDataPacket[]>(
      `SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loans' AND COLUMN_NAME = 'loan_type'`,
    );
    if (oldLoanColumn.length > 0) {
      const [[counts]] = await connection.query<RowDataPacket[]>(
        `SELECT (SELECT COUNT(*) FROM loans) + (SELECT COUNT(*) FROM loan_installments)
                + (SELECT COUNT(*) FROM repayments) AS total`,
      );
      if (Number(counts?.total) > 0) {
        throw new SetupError(
            'The loan tables are in the old shape but already hold data, so they were left alone. ' +
              'Move the data out of loans, loan_installments and repayments first, then run this again.',
          );
      }
      // Children first: repayments and instalments point at loans.
      await connection.query('DROP TABLE repayments, loan_installments, loans');
      log('✓ Upgraded the (empty) loan tables to the new shape');
    }

    // 3. The tables.
    const schema = await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8');
    await connection.query(schema);
    log('✓ Tables');

    // 4. Columns added after the first version, for groups. Step 3 skips tables that already exist,
    //    so they are added here. Every existing row is kept.
    async function addColumn(table: string, column: string, change: string) {
      const [found] = await connection.query<RowDataPacket[]>(
        'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [table, column],
      );
      if (found.length > 0) return;
      await connection.query(`ALTER TABLE ${table} ${change}`);
      log(`✓ Added ${table}.${column}`);
    }
    await addColumn(
      'borrowers',
      'group_id',
      `ADD COLUMN group_id INT UNSIGNED NULL AFTER branch_id,
       ADD CONSTRAINT fk_borrowers_group FOREIGN KEY (group_id) REFERENCES borrower_groups (id) ON DELETE SET NULL`,
    );
    await addColumn('loan_products', 'is_group', 'ADD COLUMN is_group TINYINT(1) NOT NULL DEFAULT 0 AFTER name');
    await addColumn(
      'loans',
      'group_id',
      `ADD COLUMN group_id INT UNSIGNED NULL AFTER branch_id,
       ADD CONSTRAINT fk_loans_group FOREIGN KEY (group_id) REFERENCES borrower_groups (id)`,
    );

    // For repayments and for changing a running loan.
    await addColumn('loans', 'custom_end_date', 'ADD COLUMN custom_end_date DATE NULL AFTER end_date');
    await addColumn('loans', 'closed_on', 'ADD COLUMN closed_on DATE NULL AFTER custom_end_date');
    await addColumn(
      'repayments',
      'type',
      "ADD COLUMN type ENUM('repayment', 'fees', 'penalty') NOT NULL DEFAULT 'repayment' AFTER loan_id",
    );
    await addColumn(
      'repayments',
      'account_id',
      `MODIFY payment_mode VARCHAR(100) NOT NULL DEFAULT 'Cash',
       ADD COLUMN account_id INT UNSIGNED NULL AFTER payment_mode,
       ADD KEY ix_repayments_reference (reference),
       ADD CONSTRAINT fk_repayments_account FOREIGN KEY (account_id) REFERENCES accounts (id)`,
    );
    // The branch of older repayments is the branch of their loan; after filling it in it is required.
    await addColumn('repayments', 'branch_id', 'ADD COLUMN branch_id INT UNSIGNED NULL AFTER loan_id');
    const [[branchColumn]] = await connection.query<RowDataPacket[]>(
      `SELECT IS_NULLABLE AS nullable FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'repayments' AND COLUMN_NAME = 'branch_id'`,
    );
    if (branchColumn?.nullable === 'YES') {
      await connection.query('UPDATE repayments r JOIN loans l ON l.id = r.loan_id SET r.branch_id = l.branch_id');
      await connection.query(
        `ALTER TABLE repayments MODIFY branch_id INT UNSIGNED NOT NULL,
           ADD CONSTRAINT fk_repayments_branch FOREIGN KEY (branch_id) REFERENCES branches (id)`,
      );
    }

    // For the Settings screen: details of a branch, and what a loan product starts a loan with.
    await addColumn('branches', 'address', 'ADD COLUMN address VARCHAR(255) NULL AFTER name, ADD COLUMN phone VARCHAR(20) NULL AFTER address');
    await addColumn(
      'loan_products',
      'interest_rate',
      `ADD COLUMN interest_rate DECIMAL(7,3) NULL AFTER is_active,
       ADD COLUMN repayment_cycle ENUM('monthly', 'weekly', 'daily') NULL AFTER interest_rate,
       ADD COLUMN installments SMALLINT UNSIGNED NULL AFTER repayment_cycle,
       ADD COLUMN application_fee DECIMAL(15,2) NULL AFTER installments`,
    );

    // 5. The roles. "Staff" gets its permissions only when it is made here, so what you change on the
    //    Roles screen stays.
    await connection.query("INSERT IGNORE INTO roles (name, is_admin) VALUES ('Administrator', 1)");
    const [otherRoles] = await connection.query<RowDataPacket[]>('SELECT id FROM roles WHERE is_admin = 0');
    if (otherRoles.length === 0) {
      const [staffRole] = await connection.query<ResultSetHeader>("INSERT INTO roles (name) VALUES ('Staff')");
      await connection.query('INSERT INTO role_permissions (role_id, permission) VALUES ?', [
        STAFF_PERMISSIONS.map((permission) => [staffRole.insertId, permission]),
      ]);
    }
    log('✓ Roles "Administrator" and "Staff"');

    // Staff details, and the link to a role. Before, users only had the word 'admin' or 'user'.
    await addColumn(
      'users',
      'role_id',
      `ADD COLUMN role_id INT UNSIGNED NULL AFTER full_name,
       ADD COLUMN gender ENUM('Male', 'Female') NULL AFTER role_id,
       ADD COLUMN address VARCHAR(255) NULL AFTER gender,
       ADD COLUMN phone VARCHAR(20) NULL AFTER address,
       ADD COLUMN email VARCHAR(150) NULL AFTER phone,
       ADD COLUMN all_branches TINYINT(1) NOT NULL DEFAULT 1 AFTER email,
       ADD COLUMN suspended_until DATE NULL AFTER is_active,
       ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER suspended_until`,
    );
    const [oldRoleColumn] = await connection.query<RowDataPacket[]>(
      `SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`,
    );
    if (oldRoleColumn.length > 0) {
      await connection.query(
        `UPDATE users u JOIN roles r ON r.name = IF(u.role = 'admin', 'Administrator', 'Staff') SET u.role_id = r.id`,
      );
      await connection.query(
        `ALTER TABLE users MODIFY role_id INT UNSIGNED NOT NULL, DROP COLUMN role,
           ADD CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles (id)`,
      );
      log('✓ Every user now has a role');
    }

    // The admin user.
    const [existing] = await connection.query<RowDataPacket[]>('SELECT id FROM users WHERE username = ?', [
      adminUsername,
    ]);
    if (existing.length > 0) {
      log(`✓ User "${adminUsername}" already exists (password left unchanged)`);
    } else if (adminPassword.length < 8 || Buffer.byteLength(adminPassword) > 72) {
      // Nobody can sign in yet. Everything else is still set up.
      log(`! No user "${adminUsername}" yet: set ADMIN_PASSWORD (8 to 72 characters) and start again`);
    } else {
      const passwordHash = await bcrypt.hash(adminPassword, 12);
      await connection.query(
        `INSERT INTO users (username, password_hash, full_name, role_id)
         SELECT ?, ?, 'Administrator', id FROM roles WHERE name = 'Administrator'`,
        [adminUsername, passwordHash],
      );
      log(`✓ Created user "${adminUsername}" (role: Administrator)`);
    }

    // 6. The first branch and loan products. INSERT IGNORE skips one whose name already exists.
    await connection.query("INSERT IGNORE INTO branches (name) VALUES ('MAIN BRANCH')");
    log('✓ Branch "MAIN BRANCH"');
    await connection.query("INSERT IGNORE INTO loan_products (name) VALUES ('CASH LOAN')");
    log('✓ Loan product "CASH LOAN"');
    await connection.query("INSERT IGNORE INTO loan_products (name, is_group) VALUES ('GROUP LOAN', 1)");
    log('✓ Loan product "GROUP LOAN"');

    // 7. The chart of accounts. The ones with a key are used by the app itself (see src/ledger.ts).
    //    INSERT IGNORE skips a code or key that already exists, so renamed accounts keep their name.
    const accounts: [code: string, name: string, type: string, key: string | null, isMoney: 0 | 1][] = [
      ['1000', 'Cash in Hand', 'asset', 'cash', 1],
      ['1010', 'Mobile Money', 'asset', 'mobile', 1],
      ['1020', 'Bank Account', 'asset', 'bank', 1],
      ['1100', 'Loans to Borrowers', 'asset', 'loans', 0],
      ['1200', 'Debtors', 'asset', 'debtors', 0],
      ['1210', 'Staff Advances', 'asset', 'advances', 0],
      ['1900', 'Between Branches', 'asset', 'interbranch', 0],
      ['2000', 'Creditors', 'liability', 'creditors', 0],
      ['2100', 'Payroll Deductions Payable', 'liability', 'deductions', 0],
      ['3000', 'Capital', 'equity', 'capital', 0],
      ['4000', 'Loan Interest', 'income', 'interest', 0],
      ['4010', 'Loan Fees', 'income', 'fees', 0],
      ['4020', 'Loan Penalties', 'income', 'penalties', 0],
      ['4090', 'Other Income', 'income', null, 0],
      ['5000', 'Salaries', 'expense', 'salaries', 0],
      ['5010', 'Rent', 'expense', null, 0],
      ['5020', 'Electricity and Water', 'expense', null, 0],
      ['5030', 'Transport', 'expense', null, 0],
      ['5040', 'Stationery', 'expense', null, 0],
      ['5050', 'Airtime and Internet', 'expense', null, 0],
      ['5090', 'Other Expenses', 'expense', null, 0],
    ];
    await connection.query('INSERT IGNORE INTO accounts (code, name, type, system_key, is_money) VALUES ?', [accounts]);
    log('✓ Chart of accounts');
  } finally {
    await connection.end();
  }
}
