-- ลด Disk IO (Supabase เตือน 2 ธ.ค. 2026; ฝั่ง O2O แก้ใน Makro Claim 0147)
-- การนำเข้า (อัตโนมัติ ~230 ครั้ง/วัน + ด้วยมือ) upsert รายการสินค้าเดิมของทุกออเดอร์ทุกครั้ง
-- order_items 1.2 หมื่นแถว ถูก update ไปแล้ว 1 ล้านครั้ง (~90 ครั้ง/แถว) ส่วนใหญ่ค่าเหมือนเดิมทุกช่อง
--
-- trigger นี้ข้ามการ update ที่ค่าใหม่เหมือนค่าเดิมทุกคอลัมน์ (order_items ไม่มีคอลัมน์เวลาประทับ)
-- แถวที่เปลี่ยนจริง (จำนวนส่ง, ขาด, แพ็กแล้ว ฯลฯ) ยังบันทึกตามปกติ
-- ไม่ใส่ที่ orders: synced_at คือ "ข้อมูล ณ" บนใบส่งของ ต้องขยับทุกครั้งที่ซิงก์ และตารางเล็ก (~800 แถว)
-- รันซ้ำได้
create or replace function public.skip_identical_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if to_jsonb(new) = to_jsonb(old) then
    return null; -- same values in every column: skip the write
  end if;
  return new;
end
$$;

revoke all on function public.skip_identical_update() from public, anon, authenticated;

drop trigger if exists a_skip_identical on public.order_items;
-- "a_" so it runs before any other BEFORE UPDATE trigger (they fire in name order)
create trigger a_skip_identical before update on public.order_items
  for each row execute function public.skip_identical_update();
