-- Reverses 20261215000001_scheduled_price_rules.sql. Fares already stored on rides keep their scheduled_fee inside fare_breakdown.
drop table if exists app.scheduled_price_rules;
