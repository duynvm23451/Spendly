-- Index for GET /reports/monthly:
--   WHERE user_id = ? AND type = 'EXPENSE' AND date >= ? AND date < ?
--   GROUP BY category, SUM(amount)
-- Column order: equality columns (user_id, type) -> range column (date)
-- -> category, amount so the query is answered from the index alone (covering).
-- See docs/explain.md for EXPLAIN before/after.

-- +goose Up
CREATE INDEX idx_expenses_user_type_date_cat_amt
    ON expenses (user_id, type, date, category, amount);

-- +goose Down
-- InnoDB may have dropped the automatic FK index on user_id once this index
-- existed, so recreate a plain user_id index first or the DROP would fail.
CREATE INDEX idx_expenses_user ON expenses (user_id);
DROP INDEX idx_expenses_user_type_date_cat_amt ON expenses;
