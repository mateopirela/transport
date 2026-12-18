# AWS rewrite for 20270101000000_logistics_notification_events.sql
#
# The migration only adds notification enum values, AFTER triggers that call
# the existing enqueue function, and pg_cron jobs with a dedup key. It is plain
# SQL and does not call pg_net, net.http_post, vault.* or any other
# Supabase-only function. Delivery stays in the dispatch-notifications
# function, which the existing notification_dispatch rewrite already covers.
#
# No substitutions are needed, so this script is deliberately a no-op.
# If a later edit to the migration introduces pg_net or Supabase-only calls,
# add the rewrite rules here, following the notification_dispatch rewrite.
# Otherwise this file can be dropped.