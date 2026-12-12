-- causross · Push entegrasyonu kaldırma / Push integration uninstall
drop event trigger if exists causross_ddl_end;
drop event trigger if exists causross_sql_drop;
select cron.unschedule(jobid) from cron.job where jobname in ('causross_retry', 'causross_snapshot');
delete from vault.secrets where name = 'causross_push_key';
drop schema if exists causross cascade;
