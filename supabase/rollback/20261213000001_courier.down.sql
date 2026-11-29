-- Reverses 20261213000001_courier.sql. Drops courier parcel details and delivery PINs (ride requests themselves are kept).
drop table if exists app.courier_events;
drop table if exists app.courier_orders;
