# EXPLAIN: monthly report query

The query behind `GET /reports/monthly?month=2026-11`:

```sql
SELECT category, SUM(amount)
FROM expenses
WHERE user_id = 1
  AND type = 'EXPENSE'
  AND date >= '2026-11-01' AND date < '2026-12-01'
GROUP BY category;
```

**Test data:** 200,000 rows across 2 users and 2 years. User 1 has 100,023 rows, of which 3,027 match the filter. MySQL 8.0 ran in docker compose, and `ANALYZE TABLE` was run before each measurement.

## Before: only the foreign-key index on `user_id`

This is the schema after migration 00003.

```
type: ref   key: idx_expenses_user   rows: 99711   filtered: 5.55
Extra: Using where; Using temporary
```
```
-> Filter: (type = 'EXPENSE' and date >= ... and date < ...)   (actual rows=3027)
    -> Index lookup on expenses using idx_expenses_user (user_id=1)   (actual time=0.902..153 rows=100023)
Total: ~164 ms
```

MySQL finds the user's rows through the index, then reads **all 100,023 of them** from the table and throws away 97% in the filter.

## After: migration 00004 `(user_id, type, date, category, amount)`

```
type: range   key: idx_expenses_user_type_date_cat_amt   rows: 3027   filtered: 100.00
Extra: Using where; Using index; Using temporary
```
```
-> Covering index range scan on expenses using idx_expenses_user_type_date_cat_amt
   over (user_id = 1 AND type = 'EXPENSE' AND '2026-11-01' <= date < '2026-12-01')
   (actual time=0.0797..0.886 rows=3027)
Total: ~2.6 ms
```

| | Before | After |
|---|---|---|
| Access type | `ref` (all rows for the user) | `range` (one month only) |
| Rows read | 100,023 | 3,027 |
| Table rows touched | yes | no (`Using index`: covering) |
| Time | ~164 ms | ~2.6 ms |

## Why this column order

1. **`user_id`, `type`: equality conditions come first.** The index can narrow down on several `=` columns in a row.
2. **`date`: the range condition comes next.** After a range column, later index columns can no longer narrow the search.
3. **`category`, `amount`: included only so the index covers the query.** Every column the query reads is in the index, so MySQL never reads the table rows.

`Using temporary` remains because `GROUP BY category` does not follow the index order, which is `date` before `category`. The temporary table holds one row per category (6 rows here), so this is cheap. Putting `category` before `date` would remove it, but then the `date` range could no longer be used to narrow the scan.

## Anti-pattern: a function on the column

```sql
... AND YEAR(date) = 2026 AND MONTH(date) = 11
```
```
-> Covering index lookup ... (user_id=1, type='EXPENSE')   (actual rows=80020)
Total: ~28 ms
```

MySQL can't search an index on `date` by `MONTH(date)`, so only the `(user_id, type)` prefix is used and it scans 80,020 entries. This is why `report.ParseMonth` builds a half-open range `[from, to)` instead.

## Side note: InnoDB dropped the FK index on its own

`FOREIGN KEY (user_id)` makes InnoDB create an index on `user_id` automatically. Once migration 00004 added an index that starts with `user_id`, InnoDB dropped the automatic one, because the new index can enforce the foreign key. `SHOW INDEX` afterwards lists only `PRIMARY` and the new index.

That is why the Down migration recreates `idx_expenses_user` before dropping the composite index. Without that step, MySQL refuses the `DROP INDEX`, because the foreign key needs an index on `user_id`.

## Reproduce

```bash
docker compose up -d --build
# register a second user via POST /auth/register (user_id 2), then:
docker compose exec mysql mysql -uroot -proot-local spendly
```
```sql
SET SESSION cte_max_recursion_depth = 300000;
INSERT INTO expenses (user_id, date, type, category, amount, memo)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000)
SELECT 1 + (i % 2),
       DATE_SUB('2026-11-28', INTERVAL (i % 730) DAY),
       IF(i % 10 = 0, 'INCOME', 'EXPENSE'),
       ELT(1 + (i % 6), 'Food', 'Transport', 'Rent', 'Utilities', 'Books', 'Entertainment'),
       100 + (i % 5000), 'bulk'
FROM n;
ANALYZE TABLE expenses;
EXPLAIN ANALYZE SELECT ...;   -- the query above
```

Afterwards, run `docker compose down -v` to go back to the clean seed data.
