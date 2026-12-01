-- r2-cleanup (ลบไฟล์ R2 ของออเดอร์ที่ลบไปแล้ว ทุกวัน 03:10 UTC) ไม่เคยทำงานสำเร็จเลยตั้งแต่สร้าง (10 ก.ย. 2026):
-- คำสั่งที่บันทึกไว้ใน cron.job เครื่องหมาย quote หาย ("..." แทน '...', Content-Type ไม่มี quote)
-- Postgres จึงอ่าน URL เป็นชื่อคอลัมน์และ error ทุกคืน r2_delete_queue ค้างอยู่ ~1,500 ไฟล์
-- ไฟล์นี้ตั้งคำสั่งใหม่ให้ถูก และให้รอคำตอบได้ 60 วินาที (ค่าเริ่มต้นของ pg_net คือ 5 วินาที)
-- รันหลัง 0046 รันซ้ำได้ (ถ้ายังไม่มีงานชื่อนี้ จะสร้างให้)
do $$
declare
  v_cmd text := $cmd$select net.http_post(
    url := 'https://kprlqjxwolljkgqyzygf.supabase.co/functions/v1/cleanup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cleanup-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cleanup_secret')
    ),
    timeout_milliseconds := 60000
  )$cmd$;
  v_id bigint;
begin
  select jobid into v_id from cron.job where jobname = 'r2-cleanup';
  if v_id is null then
    perform cron.schedule('r2-cleanup', '10 3 * * *', v_cmd);
  else
    perform cron.alter_job(job_id := v_id, command := v_cmd);
  end if;
end
$$;
