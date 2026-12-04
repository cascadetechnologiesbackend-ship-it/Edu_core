-- Migration 0097: Add extended-day and Indian school bell period types
ALTER TYPE public.period_type ADD VALUE IF NOT EXISTS 'ZERO_PERIOD';
--> statement-breakpoint
ALTER TYPE public.period_type ADD VALUE IF NOT EXISTS 'SNACK_BREAK';
--> statement-breakpoint
ALTER TYPE public.period_type ADD VALUE IF NOT EXISTS 'REMEDIAL';
--> statement-breakpoint
ALTER TYPE public.period_type ADD VALUE IF NOT EXISTS 'PREP';
--> statement-breakpoint
ALTER TYPE public.period_type ADD VALUE IF NOT EXISTS 'ACTIVITY';
--> statement-breakpoint
ALTER TYPE public.period_type ADD VALUE IF NOT EXISTS 'EVENING_GAMES';
