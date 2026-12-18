-- eFinance database tables.
-- Safe to run more than once: "IF NOT EXISTS" skips tables that are already there.
-- Run it with:  npm run db:setup   (from the server folder)
--
-- How the tables connect (FOREIGN KEY = "this column must point at a row that exists"):
--
--   branches ─┬─< borrowers ─┬─< guarantors      (deleted together with their borrower)
--             │              ├─< collaterals     (deleted together with their borrower)
--             │              └─< loans ─┬─< loan_installments   (the repayment schedule)
--             ├──────────────────< loans └─< repayments          (money received)
--             └─< borrower_groups ─┬─< borrowers   (the group's members; may be in no group)
--                                  └─< loans       (the group's loans, one per member)
--   loan_products ──< loans     (CASH LOAN, …)
--   loans ──< loan_additions, loan_charges, loan_events   (more money lent, extra costs, history)
--   accounts ──< journal_lines >── journal_entries        (the books: every movement of money)
--   accounts ──< cash_items, debts ──< debt_payments, money_transfers   (expenses, debtors, banking)
--   roles ──< users, roles ──< role_permissions    (what each member of staff may do)
--   users ──< user_branches >── branches           (staff who may only see some branches)
--   users ──< sessions          (who is signed in on which device)
--   users ──< contracts, leaves, staff_advances, payrolls           (H Resource)
--   users ──< loans             (loan officer, and who applied / approved / paid out / rejected)
--
-- A borrower or a group that has loans cannot be deleted, and neither can a loan that has
-- repayments: the money history must never disappear.

-- What staff may do. A role holds permissions, and every member of staff has one role.
CREATE TABLE IF NOT EXISTS roles (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name        VARCHAR(50)   NOT NULL,
  -- 1 = may do everything (Administrator). Such a role has no rows in role_permissions.
  is_admin    TINYINT(1)    NOT NULL DEFAULT 0,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per thing a role may do, e.g. 'loans.approve'. All of them: server/src/permissions.ts
CREATE TABLE IF NOT EXISTS role_permissions (
  role_id     INT UNSIGNED  NOT NULL,
  permission  VARCHAR(50)   NOT NULL,
  PRIMARY KEY (role_id, permission),
  CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- People who can sign in to the admin side of the app (staff).
CREATE TABLE IF NOT EXISTS users (
  id             INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  username       VARCHAR(50)   NOT NULL,
  -- Never the real password: a one-way bcrypt hash of it (starts with "$2b$").
  password_hash  VARCHAR(255)  NOT NULL,
  full_name      VARCHAR(100)  NULL,
  role_id        INT UNSIGNED  NOT NULL,
  gender         ENUM('Male', 'Female') NULL,
  address        VARCHAR(255)  NULL,
  phone          VARCHAR(20)   NULL,
  email          VARCHAR(150)  NULL,
  -- 1 = may work in every branch, 0 = only in the ones listed in user_branches.
  all_branches   TINYINT(1)    NOT NULL DEFAULT 1,
  -- 0 = blocked (cannot sign in), 1 = active.
  is_active      TINYINT(1)    NOT NULL DEFAULT 1,
  -- Cannot sign in up to and including this day; after it everything works again by itself.
  suspended_until DATE         NULL,
  -- 1 = the password was given by someone else; a new one must be chosen first.
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  last_login_at  DATETIME      NULL,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- No two users may have the same username ("Admin" and "admin" count as the same).
  UNIQUE KEY uq_users_username (username),
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per signed-in device. The app keeps a secret token; we keep only its SHA-256
-- fingerprint, so a copy of this table is useless to anyone who steals it.
CREATE TABLE IF NOT EXISTS sessions (
  id                 INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id            INT UNSIGNED  NOT NULL,
  token_hash         CHAR(64)      NOT NULL,
  -- When this user signed in before this session (shown as "Last seen 2 days ago").
  previous_login_at  DATETIME      NULL,
  created_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at         DATETIME      NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_token (token_hash),
  KEY ix_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Offices of the business. Every borrower and loan belongs to one.
CREATE TABLE IF NOT EXISTS branches (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name        VARCHAR(100)  NOT NULL,
  address     VARCHAR(255)  NULL,
  phone       VARCHAR(20)   NULL,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_branches_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The branches of staff who may not see all of them (users.all_branches = 0).
CREATE TABLE IF NOT EXISTS user_branches (
  user_id    INT UNSIGNED  NOT NULL,
  branch_id  INT UNSIGNED  NOT NULL,
  PRIMARY KEY (user_id, branch_id),
  CONSTRAINT fk_user_branches_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_branches_branch FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Groups of borrowers who borrow together ("Groups" / Group Loans in eFinance). Every member has
-- a loan of their own; together those loans may not be more than the group's loan_amount.
-- (Named borrower_groups because GROUPS is a reserved word in MySQL 8.)
CREATE TABLE IF NOT EXISTS borrower_groups (
  id                 INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  branch_id          INT UNSIGNED   NOT NULL,
  name               VARCHAR(150)   NOT NULL,
  -- A name, not a link to a borrower: as in eFinance, the leader may be anyone.
  leader_name        VARCHAR(150)   NOT NULL,
  phone              VARCHAR(20)    NULL,
  address            VARCHAR(255)   NULL,
  -- "Group Loan Amount": the most the members' running loans may add up to.
  loan_amount        DECIMAL(15,2)  NOT NULL,
  -- "Group Loan Interest Rate" in percent and the disbursement date: what a new member's loan
  -- starts with. Each loan keeps its own copy, so changing these never changes a loan.
  interest_rate      DECIMAL(7,3)   NULL,
  disbursement_date  DATE           NOT NULL,
  loan_officer_id    INT UNSIGNED   NOT NULL,
  registered_by      INT UNSIGNED   NOT NULL,
  created_at         DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- Two groups in one branch can't share a name, so nobody picks the wrong one.
  UNIQUE KEY uq_groups_name (branch_id, name),
  CONSTRAINT ck_groups_amounts CHECK (
    loan_amount > 0 AND (interest_rate IS NULL OR (interest_rate >= 0 AND interest_rate <= 1000))
  ),
  CONSTRAINT fk_groups_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_groups_officer FOREIGN KEY (loan_officer_id) REFERENCES users (id),
  CONSTRAINT fk_groups_registered_by FOREIGN KEY (registered_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The people who borrow. Their id, padded to 8 digits, is the "Client ID" (00000016).
CREATE TABLE IF NOT EXISTS borrowers (
  id                 INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  branch_id          INT UNSIGNED  NOT NULL,
  -- The group the borrower is a member of ("Assign Group"); empty = none.
  group_id           INT UNSIGNED  NULL,
  full_name          VARCHAR(150)  NOT NULL,
  gender             ENUM('Male', 'Female') NOT NULL,
  occupation         VARCHAR(50)   NOT NULL,
  position           VARCHAR(100)  NULL,
  address1           VARCHAR(255)  NULL,
  address2           VARCHAR(255)  NULL,
  place_of_birth     VARCHAR(100)  NULL,
  date_of_birth      DATE          NULL,
  -- Also the borrower's sign-in name for the borrower side, so no two borrowers may share it.
  phone              VARCHAR(20)   NULL,
  -- Government employees' payroll check number.
  check_number       VARCHAR(50)   NULL,
  id_type            VARCHAR(30)   NULL,
  id_number          VARCHAR(50)   NULL,
  registration_date  DATE          NOT NULL,
  -- How the borrower receives and repays money.
  payment_method     VARCHAR(30)   NULL,
  bank_name          VARCHAR(100)  NULL,
  account_number     VARCHAR(50)   NULL,
  -- bcrypt hash of the borrower's PIN for the borrower side (set later by staff).
  pin_hash           VARCHAR(255)  NULL,
  registered_by      INT UNSIGNED  NOT NULL,
  created_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_borrowers_phone (phone),
  KEY ix_borrowers_name (full_name),
  CONSTRAINT fk_borrowers_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  -- Deleting a group leaves its members in place, in no group.
  CONSTRAINT fk_borrowers_group FOREIGN KEY (group_id) REFERENCES borrower_groups (id) ON DELETE SET NULL,
  CONSTRAINT fk_borrowers_registered_by FOREIGN KEY (registered_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Up to two people who promise to repay if the borrower doesn't.
CREATE TABLE IF NOT EXISTS guarantors (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  borrower_id   INT UNSIGNED  NOT NULL,
  -- 1 = Guarantor 1, 2 = Guarantor 2.
  slot          TINYINT UNSIGNED NOT NULL,
  full_name     VARCHAR(150)  NOT NULL,
  address       VARCHAR(255)  NULL,
  phone         VARCHAR(20)   NULL,
  relationship  VARCHAR(50)   NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_guarantors_slot (borrower_id, slot),
  CONSTRAINT ck_guarantors_slot CHECK (slot IN (1, 2)),
  CONSTRAINT fk_guarantors_borrower FOREIGN KEY (borrower_id) REFERENCES borrowers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Things the borrower pledges as security (e.g. a motorbike), with their estimated value.
CREATE TABLE IF NOT EXISTS collaterals (
  id           INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  borrower_id  INT UNSIGNED   NOT NULL,
  item_name    VARCHAR(150)   NOT NULL,
  value        DECIMAL(15,2)  NULL,
  PRIMARY KEY (id),
  CONSTRAINT ck_collaterals_value CHECK (value IS NULL OR value >= 0),
  CONSTRAINT fk_collaterals_borrower FOREIGN KEY (borrower_id) REFERENCES borrowers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The chart of accounts: the headings money is booked under (Cash in Hand, Loan Interest, Rent …).
--   asset = what we have or are owed, liability = what we owe, equity = the owners' money,
--   income = money earned, expense = money spent.
CREATE TABLE IF NOT EXISTS accounts (
  id              INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  code            VARCHAR(10)   NOT NULL,
  name            VARCHAR(100)  NOT NULL,
  type            ENUM('asset', 'liability', 'equity', 'income', 'expense') NOT NULL,
  -- Set for the accounts the app itself books to ('cash', 'loans', 'interest' …), so it can find
  -- them even after they are renamed. These can't be deleted.
  system_key      VARCHAR(30)   NULL,
  -- 1 = holds money (cash, mobile money, a bank account): can be chosen as "Payment Mode".
  is_money        TINYINT(1)    NOT NULL DEFAULT 0,
  bank_name       VARCHAR(100)  NULL,
  account_number  VARCHAR(50)   NULL,
  notes           VARCHAR(500)  NULL,
  -- 0 = no longer used: what is booked on it stays, but it can't be chosen any more.
  is_active       TINYINT(1)    NOT NULL DEFAULT 1,
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_accounts_code (code),
  UNIQUE KEY uq_accounts_name (name),
  UNIQUE KEY uq_accounts_system_key (system_key),
  CONSTRAINT ck_accounts_money CHECK (is_money = 0 OR type = 'asset')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The journal: one entry for every movement of money, made by the app itself (a repayment, a
-- loan paid out, an expense …) or typed in by staff (kind 'manual'). "Double entry": the lines of
-- an entry say where the money came from (credit) and where it went (debit), and both sides are
-- always equal. Cash book, trial balance, income statement … are all added up from these lines.
CREATE TABLE IF NOT EXISTS journal_entries (
  id             INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  branch_id      INT UNSIGNED  NOT NULL,
  entry_date     DATE          NOT NULL,
  -- What it belongs to: kind 'repayment' + source_id 12 = repayment number 12.
  kind           VARCHAR(30)   NOT NULL,
  source_id      INT UNSIGNED  NULL,
  title          VARCHAR(200)  NOT NULL,
  description    VARCHAR(500)  NULL,
  created_by     INT UNSIGNED  NOT NULL,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Never deleted: a mistaken entry is cancelled and then no longer counts.
  cancelled_at   DATETIME      NULL,
  cancelled_by   INT UNSIGNED  NULL,
  cancel_reason  VARCHAR(500)  NULL,
  PRIMARY KEY (id),
  KEY ix_entries_date (branch_id, entry_date),
  KEY ix_entries_source (kind, source_id),
  CONSTRAINT fk_entries_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_entries_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_entries_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS journal_lines (
  id          INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  entry_id    INT UNSIGNED   NOT NULL,
  account_id  INT UNSIGNED   NOT NULL,
  debit       DECIMAL(15,2)  NOT NULL DEFAULT 0,
  credit      DECIMAL(15,2)  NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  -- A line is either a debit or a credit.
  CONSTRAINT ck_lines_one_side CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
  CONSTRAINT fk_lines_entry FOREIGN KEY (entry_id) REFERENCES journal_entries (id) ON DELETE CASCADE,
  CONSTRAINT fk_lines_account FOREIGN KEY (account_id) REFERENCES accounts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The kinds of loan the business offers (e.g. CASH LOAN), chosen on the loan application.
CREATE TABLE IF NOT EXISTS loan_products (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name        VARCHAR(100)  NOT NULL,
  -- 1 = only for group loans (GROUP LOAN): the normal loan application doesn't offer it.
  is_group    TINYINT(1)    NOT NULL DEFAULT 0,
  -- 0 = no longer offered: old loans keep it, new applications can't choose it.
  is_active   TINYINT(1)    NOT NULL DEFAULT 1,
  -- What a new loan application starts with when this product is chosen; empty = nothing.
  interest_rate    DECIMAL(7,3)   NULL,
  repayment_cycle  ENUM('monthly', 'weekly', 'daily') NULL,
  installments     SMALLINT UNSIGNED NULL,
  application_fee  DECIMAL(15,2)  NULL,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_loan_products_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Loans. Amounts are the totals for the whole loan; what is still owed is these minus the repayments.
--
-- The journey of a loan (status), with the eFinance list it shows in:
--   pending           applied for                          → Awaiting Approval
--   reject_requested  someone asked for it to be rejected  → Awaiting Reject
--   approved          approved, money not paid out yet     → Awaiting Disbursal
--   active            money paid out, being repaid         → All Loans
--   closed            fully repaid
--   restructured      replaced by a new loan
--   rejected          not approved                         → Rejected Loans
CREATE TABLE IF NOT EXISTS loans (
  id                    INT UNSIGNED       NOT NULL AUTO_INCREMENT,
  borrower_id           INT UNSIGNED       NOT NULL,
  -- The borrower's branch at the time of the application.
  branch_id             INT UNSIGNED       NOT NULL,
  -- For a group loan: the group it was taken in. It stays even if the member leaves the group.
  group_id              INT UNSIGNED       NULL,
  product_id            INT UNSIGNED       NOT NULL,
  -- How the interest is worked out. 'flat' = principal × rate ÷ 100, once for the whole loan.
  interest_method       ENUM('flat')       NOT NULL DEFAULT 'flat',
  -- The interest rate in percent for the whole loan: 13.000 = 13 %.
  interest_rate         DECIMAL(7,3)       NOT NULL,
  -- How often an instalment is due ("Loan Term" in eFinance).
  repayment_cycle       ENUM('monthly', 'weekly', 'daily') NOT NULL,
  -- How many instalments ("No. of Repayments").
  installments          SMALLINT UNSIGNED  NOT NULL,
  -- The amount applied for. principal starts the same and becomes the approved amount.
  proposed_amount       DECIMAL(15,2)      NOT NULL,
  principal             DECIMAL(15,2)      NOT NULL,
  interest              DECIMAL(15,2)      NOT NULL DEFAULT 0,
  -- The application fee (later also other charges).
  fees                  DECIMAL(15,2)      NOT NULL DEFAULT 0,
  -- Penalties added so far for late payment.
  penalty               DECIMAL(15,2)      NOT NULL DEFAULT 0,
  status                ENUM('pending', 'reject_requested', 'approved', 'active', 'closed', 'restructured', 'rejected')
                        NOT NULL DEFAULT 'pending',
  -- The day the money is to be paid out (after Disburse: the day it was), and the first due day.
  disbursement_date     DATE               NOT NULL,
  first_payment_date    DATE               NOT NULL,
  -- The day the money was actually paid out (set by Disburse; empty until then).
  released_on           DATE               NULL,
  -- The day the last instalment is due.
  end_date              DATE               NULL,
  -- "Change end date": the day picked by staff instead of the one the schedule gives; empty = not changed.
  custom_end_date       DATE               NULL,
  -- The day it was fully repaid (status closed) or replaced by a new loan (status restructured).
  closed_on             DATE               NULL,
  -- Approval: when, by whom, and any notes.
  approved_on           DATE               NULL,
  approved_by           INT UNSIGNED       NULL,
  approval_notes        VARCHAR(500)       NULL,
  -- Who paid the money out.
  disbursed_by          INT UNSIGNED       NULL,
  -- Rejection: why, who asked for it, and who confirmed it when.
  reject_reason         VARCHAR(500)       NULL,
  reject_requested_by   INT UNSIGNED       NULL,
  rejected_on           DATE               NULL,
  rejected_by           INT UNSIGNED       NULL,
  -- For a restructured loan: the loan it replaces.
  restructured_from_id  INT UNSIGNED       NULL,
  loan_officer_id       INT UNSIGNED       NULL,
  created_by            INT UNSIGNED       NOT NULL,
  created_at            DATETIME           NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME           NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_loans_status (status),
  KEY ix_loans_released (released_on),
  CONSTRAINT ck_loans_amounts CHECK (
    proposed_amount > 0 AND principal > 0 AND interest >= 0 AND fees >= 0 AND penalty >= 0
    AND installments > 0 AND interest_rate >= 0 AND interest_rate <= 1000
  ),
  -- The first instalment is always due after the money is paid out.
  CONSTRAINT ck_loans_dates CHECK (first_payment_date > disbursement_date),
  CONSTRAINT fk_loans_borrower FOREIGN KEY (borrower_id) REFERENCES borrowers (id),
  CONSTRAINT fk_loans_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_loans_group FOREIGN KEY (group_id) REFERENCES borrower_groups (id),
  CONSTRAINT fk_loans_product FOREIGN KEY (product_id) REFERENCES loan_products (id),
  CONSTRAINT fk_loans_restructured_from FOREIGN KEY (restructured_from_id) REFERENCES loans (id),
  CONSTRAINT fk_loans_officer FOREIGN KEY (loan_officer_id) REFERENCES users (id),
  CONSTRAINT fk_loans_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_loans_approved_by FOREIGN KEY (approved_by) REFERENCES users (id),
  CONSTRAINT fk_loans_disbursed_by FOREIGN KEY (disbursed_by) REFERENCES users (id),
  CONSTRAINT fk_loans_reject_requested_by FOREIGN KEY (reject_requested_by) REFERENCES users (id),
  CONSTRAINT fk_loans_rejected_by FOREIGN KEY (rejected_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The repayment schedule: what is due on which day, split into principal, interest and fees.
CREATE TABLE IF NOT EXISTS loan_installments (
  id              INT UNSIGNED       NOT NULL AUTO_INCREMENT,
  loan_id         INT UNSIGNED       NOT NULL,
  number          SMALLINT UNSIGNED  NOT NULL,
  due_date        DATE               NOT NULL,
  principal_part  DECIMAL(15,2)      NOT NULL DEFAULT 0,
  interest_part   DECIMAL(15,2)      NOT NULL DEFAULT 0,
  fees_part       DECIMAL(15,2)      NOT NULL DEFAULT 0,
  amount          DECIMAL(15,2)      NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_installments_number (loan_id, number),
  KEY ix_installments_due (due_date),
  CONSTRAINT ck_installments_split CHECK (
    principal_part >= 0 AND interest_part >= 0 AND fees_part >= 0
    AND amount = principal_part + interest_part + fees_part
  ),
  CONSTRAINT fk_installments_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Money received. Each payment is split into what it paid off, and the parts must add up exactly.
-- A mistaken payment is never deleted: it is cancelled (cancelled_at is set) and then counts as zero.
CREATE TABLE IF NOT EXISTS repayments (
  id              INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  loan_id         INT UNSIGNED   NOT NULL,
  -- The branch that received the money. It stays, even if the loan later moves to another branch.
  branch_id       INT UNSIGNED   NOT NULL,
  -- "Payment Type": repayment = Loan Repayments, fees = Loan Application Fees, penalty = Penalty.
  type            ENUM('repayment', 'fees', 'penalty') NOT NULL DEFAULT 'repayment',
  paid_on         DATE           NOT NULL,
  amount          DECIMAL(15,2)  NOT NULL,
  principal_part  DECIMAL(15,2)  NOT NULL DEFAULT 0,
  interest_part   DECIMAL(15,2)  NOT NULL DEFAULT 0,
  fees_part       DECIMAL(15,2)  NOT NULL DEFAULT 0,
  penalty_part    DECIMAL(15,2)  NOT NULL DEFAULT 0,
  -- How the money came in (Cash, Mobile Money, Bank, …) and its receipt/transaction number.
  -- payment_mode is the name at that moment; account_id is where the money went (see accounts).
  payment_mode    VARCHAR(100)   NOT NULL DEFAULT 'Cash',
  account_id      INT UNSIGNED   NULL,
  reference       VARCHAR(100)   NULL,
  notes           VARCHAR(500)   NULL,
  received_by     INT UNSIGNED   NOT NULL,
  created_at      DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at    DATETIME       NULL,
  cancelled_by    INT UNSIGNED   NULL,
  cancel_reason   VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  KEY ix_repayments_paid_on (paid_on),
  KEY ix_repayments_reference (reference),
  CONSTRAINT ck_repayments_split CHECK (
    amount > 0 AND principal_part >= 0 AND interest_part >= 0 AND fees_part >= 0 AND penalty_part >= 0
    AND amount = principal_part + interest_part + fees_part + penalty_part
  ),
  CONSTRAINT fk_repayments_loan FOREIGN KEY (loan_id) REFERENCES loans (id),
  CONSTRAINT fk_repayments_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_repayments_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_repayments_received_by FOREIGN KEY (received_by) REFERENCES users (id),
  CONSTRAINT fk_repayments_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- "Addition Loan": more money lent on a loan that is already running. The interest is worked out at
-- the loan's own rate; both are added to the loan and spread over the instalments still to come.
CREATE TABLE IF NOT EXISTS loan_additions (
  id             INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  loan_id        INT UNSIGNED   NOT NULL,
  added_on       DATE           NOT NULL,
  principal      DECIMAL(15,2)  NOT NULL,
  interest       DECIMAL(15,2)  NOT NULL DEFAULT 0,
  -- The money account it was paid out from.
  account_id     INT UNSIGNED   NOT NULL,
  created_by     INT UNSIGNED   NOT NULL,
  created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at   DATETIME       NULL,
  cancelled_by   INT UNSIGNED   NULL,
  cancel_reason  VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  CONSTRAINT ck_additions_amounts CHECK (principal > 0 AND interest >= 0),
  CONSTRAINT fk_additions_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE CASCADE,
  CONSTRAINT fk_additions_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_additions_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_additions_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- "Add Charges": extra costs on a running loan. Fees are put on the next instalment; a penalty
-- stands apart from the schedule and is always paid first.
CREATE TABLE IF NOT EXISTS loan_charges (
  id             INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  loan_id        INT UNSIGNED   NOT NULL,
  type           ENUM('fees', 'penalty') NOT NULL,
  charged_on     DATE           NOT NULL,
  amount         DECIMAL(15,2)  NOT NULL,
  created_by     INT UNSIGNED   NOT NULL,
  created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at   DATETIME       NULL,
  cancelled_by   INT UNSIGNED   NULL,
  cancel_reason  VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  CONSTRAINT ck_charges_amount CHECK (amount > 0),
  CONSTRAINT fk_charges_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE CASCADE,
  CONSTRAINT fk_charges_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_charges_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A loan's diary: changes that have no column of their own (new officer, new end date, moved to
-- another branch …), with who did it and when.
CREATE TABLE IF NOT EXISTS loan_events (
  id           INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  loan_id      INT UNSIGNED  NOT NULL,
  happened_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id      INT UNSIGNED  NOT NULL,
  action       VARCHAR(50)   NOT NULL,
  detail       VARCHAR(700)  NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_events_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE CASCADE,
  CONSTRAINT fk_events_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Expenses (rent, transport …) and other income (anything earned that isn't a loan).
-- An expense entered by an admin counts at once. Entered by other staff it first waits for an
-- admin (status 'requested') and is only booked when it is approved.
CREATE TABLE IF NOT EXISTS cash_items (
  id                INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  branch_id         INT UNSIGNED   NOT NULL,
  kind              ENUM('expense', 'income') NOT NULL,
  -- What it was for: an expense account (Rent …) or an income account.
  account_id        INT UNSIGNED   NOT NULL,
  -- Where the money came from or went to: Cash in Hand, Mobile Money, a bank account.
  money_account_id  INT UNSIGNED   NOT NULL,
  happened_on       DATE           NOT NULL,
  amount            DECIMAL(15,2)  NOT NULL,
  -- Who was paid, or who paid us.
  person            VARCHAR(150)   NULL,
  reference         VARCHAR(100)   NULL,
  notes             VARCHAR(500)   NULL,
  status            ENUM('requested', 'done', 'rejected') NOT NULL DEFAULT 'done',
  decided_by        INT UNSIGNED   NULL,
  decided_at        DATETIME       NULL,
  reject_reason     VARCHAR(500)   NULL,
  created_by        INT UNSIGNED   NOT NULL,
  created_at        DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at      DATETIME       NULL,
  cancelled_by      INT UNSIGNED   NULL,
  cancel_reason     VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  KEY ix_cash_items_list (kind, branch_id, happened_on),
  CONSTRAINT ck_cash_items_amount CHECK (amount > 0),
  CONSTRAINT fk_cash_items_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_cash_items_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_cash_items_money FOREIGN KEY (money_account_id) REFERENCES accounts (id),
  CONSTRAINT fk_cash_items_decided_by FOREIGN KEY (decided_by) REFERENCES users (id),
  CONSTRAINT fk_cash_items_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_cash_items_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Debtors (people who owe the business, apart from loans) and creditors (people the business owes).
-- What is left = amount − the payments below.
CREATE TABLE IF NOT EXISTS debts (
  id             INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  branch_id      INT UNSIGNED   NOT NULL,
  kind           ENUM('debtor', 'creditor') NOT NULL,
  name           VARCHAR(150)   NOT NULL,
  phone          VARCHAR(20)    NULL,
  started_on     DATE           NOT NULL,
  amount         DECIMAL(15,2)  NOT NULL,
  -- How the debt began. A money account: money was handed over (given to a debtor, borrowed from
  -- a creditor). An income or expense account: earned but not received, or bought but not paid.
  account_id     INT UNSIGNED   NOT NULL,
  notes          VARCHAR(500)   NULL,
  created_by     INT UNSIGNED   NOT NULL,
  created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at   DATETIME       NULL,
  cancelled_by   INT UNSIGNED   NULL,
  cancel_reason  VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  KEY ix_debts_list (kind, branch_id, started_on),
  CONSTRAINT ck_debts_amount CHECK (amount > 0),
  CONSTRAINT fk_debts_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_debts_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_debts_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_debts_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Payments on those debts: received from a debtor, or paid to a creditor.
CREATE TABLE IF NOT EXISTS debt_payments (
  id             INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  debt_id        INT UNSIGNED   NOT NULL,
  paid_on        DATE           NOT NULL,
  amount         DECIMAL(15,2)  NOT NULL,
  account_id     INT UNSIGNED   NOT NULL,
  reference      VARCHAR(100)   NULL,
  created_by     INT UNSIGNED   NOT NULL,
  created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at   DATETIME       NULL,
  cancelled_by   INT UNSIGNED   NULL,
  cancel_reason  VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  CONSTRAINT ck_debt_payments_amount CHECK (amount > 0),
  CONSTRAINT fk_debt_payments_debt FOREIGN KEY (debt_id) REFERENCES debts (id),
  CONSTRAINT fk_debt_payments_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_debt_payments_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_debt_payments_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- "Banking": the business's own money moving about.
--   transfer     between two of our accounts (cash taken to the bank, or taken out again)
--   branch       cash or bank money sent to another branch
--   capital_in   the owners put money in; also used for the money there was on the first day
--   capital_out  the owners took money out
CREATE TABLE IF NOT EXISTS money_transfers (
  id               INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  branch_id        INT UNSIGNED   NOT NULL,
  kind             ENUM('transfer', 'branch', 'capital_in', 'capital_out') NOT NULL,
  moved_on         DATE           NOT NULL,
  amount           DECIMAL(15,2)  NOT NULL,
  from_account_id  INT UNSIGNED   NULL,
  to_account_id    INT UNSIGNED   NULL,
  to_branch_id     INT UNSIGNED   NULL,
  reference        VARCHAR(100)   NULL,
  notes            VARCHAR(500)   NULL,
  created_by       INT UNSIGNED   NOT NULL,
  created_at       DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at     DATETIME       NULL,
  cancelled_by     INT UNSIGNED   NULL,
  cancel_reason    VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  KEY ix_transfers_list (branch_id, moved_on),
  -- Which of the "from" and "to" columns each kind fills in.
  CONSTRAINT ck_transfers_shape CHECK (
    amount > 0
    AND (from_account_id IS NULL) = (kind = 'capital_in')
    AND (to_account_id IS NULL) = (kind = 'capital_out')
    AND (to_branch_id IS NOT NULL) = (kind = 'branch')
  ),
  CONSTRAINT fk_transfers_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_transfers_to_branch FOREIGN KEY (to_branch_id) REFERENCES branches (id),
  CONSTRAINT fk_transfers_from FOREIGN KEY (from_account_id) REFERENCES accounts (id),
  CONSTRAINT fk_transfers_to FOREIGN KEY (to_account_id) REFERENCES accounts (id),
  CONSTRAINT fk_transfers_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_transfers_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --- Settings ---

-- The company's details, one row each: name = 'phone', value = '+255 …' (see routes/settings.ts).
CREATE TABLE IF NOT EXISTS settings (
  name   VARCHAR(50)   NOT NULL,
  value  VARCHAR(500)  NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --- H Resource ---

-- Messages for all staff. After show_until a message moves to the old ones.
CREATE TABLE IF NOT EXISTS announcements (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  title       VARCHAR(150)  NOT NULL,
  body        TEXT          NOT NULL,
  show_until  DATE          NULL,
  created_by  INT UNSIGNED  NOT NULL,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_announcements_created_by FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Work contracts. The basic salary of the payroll comes from the contract running in that month.
CREATE TABLE IF NOT EXISTS contracts (
  id            INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED   NOT NULL,
  job_title     VARCHAR(100)   NOT NULL,
  basic_salary  DECIMAL(15,2)  NOT NULL,
  start_on      DATE           NOT NULL,
  -- Empty = no end date agreed.
  end_on        DATE           NULL,
  notes         VARCHAR(500)   NULL,
  created_by    INT UNSIGNED   NOT NULL,
  created_at    DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT ck_contracts CHECK (basic_salary > 0 AND (end_on IS NULL OR end_on >= start_on)),
  CONSTRAINT fk_contracts_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_contracts_created_by FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- "Apply Leave": staff ask, someone who may approve decides.
CREATE TABLE IF NOT EXISTS leaves (
  id              INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  user_id         INT UNSIGNED   NOT NULL,
  kind            ENUM('annual', 'sick', 'maternity', 'paternity', 'compassionate', 'unpaid', 'other') NOT NULL,
  from_on         DATE           NOT NULL,
  to_on           DATE           NOT NULL,
  reason          VARCHAR(500)   NULL,
  -- Who does the work meanwhile, and where the person can be reached.
  substitute      VARCHAR(150)   NULL,
  address         VARCHAR(255)   NULL,
  phone           VARCHAR(20)    NULL,
  status          ENUM('requested', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'requested',
  decided_by      INT UNSIGNED   NULL,
  decided_at      DATETIME       NULL,
  decision_notes  VARCHAR(500)   NULL,
  created_at      DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_leaves_days (status, from_on, to_on),
  CONSTRAINT ck_leaves_days CHECK (to_on >= from_on),
  CONSTRAINT fk_leaves_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_leaves_decided_by FOREIGN KEY (decided_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Salary paid before its time. What someone still owes = their paid advances − what the payroll
-- took off (payrolls.advance).
CREATE TABLE IF NOT EXISTS staff_advances (
  id                INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  user_id           INT UNSIGNED   NOT NULL,
  branch_id         INT UNSIGNED   NOT NULL,
  requested_amount  DECIMAL(15,2)  NOT NULL,
  notes             VARCHAR(500)   NULL,
  status            ENUM('requested', 'paid', 'rejected', 'cancelled') NOT NULL DEFAULT 'requested',
  -- Filled in when it is approved: the amount agreed, where the money came from and when.
  amount            DECIMAL(15,2)  NULL,
  account_id        INT UNSIGNED   NULL,
  paid_on           DATE           NULL,
  decided_by        INT UNSIGNED   NULL,
  decided_at        DATETIME       NULL,
  decision_notes    VARCHAR(500)   NULL,
  created_at        DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT ck_advances CHECK (
    requested_amount > 0 AND (status <> 'paid' OR (amount > 0 AND account_id IS NOT NULL AND paid_on IS NOT NULL))
  ),
  CONSTRAINT fk_advances_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_advances_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_advances_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_advances_decided_by FOREIGN KEY (decided_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One salary: one person, one month. Each row is also the payslip.
CREATE TABLE IF NOT EXISTS payrolls (
  id             INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  user_id        INT UNSIGNED   NOT NULL,
  branch_id      INT UNSIGNED   NOT NULL,
  -- The first day of the month: 2026-12-01 = December 2026.
  month          DATE           NOT NULL,
  job_title      VARCHAR(100)   NOT NULL,
  basic          DECIMAL(15,2)  NOT NULL,
  overtime       DECIMAL(15,2)  NOT NULL DEFAULT 0,
  -- Taken off: an earlier advance, and others (NSSF, PAYE …) that the business passes on.
  advance        DECIMAL(15,2)  NOT NULL DEFAULT 0,
  deductions     DECIMAL(15,2)  NOT NULL DEFAULT 0,
  notes          VARCHAR(500)   NULL,
  -- basic + overtime − advance − deductions = what the person received.
  net            DECIMAL(15,2)  NOT NULL,
  account_id     INT UNSIGNED   NOT NULL,
  paid_on        DATE           NOT NULL,
  created_by     INT UNSIGNED   NOT NULL,
  created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at   DATETIME       NULL,
  cancelled_by   INT UNSIGNED   NULL,
  cancel_reason  VARCHAR(500)   NULL,
  PRIMARY KEY (id),
  KEY ix_payrolls_month (month, user_id),
  CONSTRAINT ck_payrolls CHECK (
    basic >= 0 AND overtime >= 0 AND advance >= 0 AND deductions >= 0 AND net >= 0
    AND net = basic + overtime - advance - deductions
  ),
  CONSTRAINT fk_payrolls_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_payrolls_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_payrolls_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_payrolls_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_payrolls_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- "Deposit request": a branch asks for money in its cash box. When it is approved, the money moves
-- as ordinary banking (money_transfers).
CREATE TABLE IF NOT EXISTS fund_requests (
  id              INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  branch_id       INT UNSIGNED   NOT NULL,
  -- Where the branch wants it: Cash in Hand, Mobile Money …
  account_id      INT UNSIGNED   NOT NULL,
  amount          DECIMAL(15,2)  NOT NULL,
  notes           VARCHAR(500)   NULL,
  status          ENUM('requested', 'done', 'rejected', 'cancelled') NOT NULL DEFAULT 'requested',
  -- What was sent in the end (its amount can differ from what was asked).
  transfer_id     INT UNSIGNED   NULL,
  decided_by      INT UNSIGNED   NULL,
  decided_at      DATETIME       NULL,
  decision_notes  VARCHAR(500)   NULL,
  created_by      INT UNSIGNED   NOT NULL,
  created_at      DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT ck_funds CHECK (amount > 0 AND (status = 'done') = (transfer_id IS NOT NULL)),
  CONSTRAINT fk_funds_branch FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT fk_funds_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_funds_transfer FOREIGN KEY (transfer_id) REFERENCES money_transfers (id),
  CONSTRAINT fk_funds_decided_by FOREIGN KEY (decided_by) REFERENCES users (id),
  CONSTRAINT fk_funds_created_by FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
