CREATE INDEX `idx_servers_pending_revision` ON `servers` (`created_at`) WHERE pending_revision IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_servers_pending_claim` ON `servers` (`created_at`) WHERE pending_claim_user_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_servers_pending_logo` ON `servers` (`created_at`) WHERE pending_logo_key IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_servers_pending_screenshot` ON `servers` (`created_at`) WHERE pending_screenshot_key IS NOT NULL;