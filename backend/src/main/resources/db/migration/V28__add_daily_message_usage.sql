-- Messages a MEMBER sent on its latest active UTC day. Kept apart from conversations so deleting one refunds nothing.
CREATE TABLE daily_message_usage (
    user_id UUID PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
    usage_date DATE NOT NULL,
    message_count INTEGER NOT NULL CHECK (message_count > 0)
);
