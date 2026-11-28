-- +goose Up
CREATE TABLE budgets (
    user_id    BIGINT UNSIGNED NOT NULL,
    category   VARCHAR(50)     NOT NULL,
    amount     BIGINT          NOT NULL, -- monthly limit in yen
    updated_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, category),
    CONSTRAINT fk_budgets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT chk_budgets_amount_positive CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- +goose Down
DROP TABLE budgets;
