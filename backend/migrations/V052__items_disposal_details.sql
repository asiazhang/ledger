ALTER TABLE items ADD COLUMN disposal_method TEXT CHECK (
    disposal_method IS NULL OR disposal_method IN ('sold', 'trade_in', 'scrapped', 'gifted', 'lost')
);
ALTER TABLE items ADD COLUMN disposal_note TEXT;
