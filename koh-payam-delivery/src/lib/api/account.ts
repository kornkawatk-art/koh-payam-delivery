// The signed-in person's own account (sign-in itself is src/lib/auth.tsx and src/lib/mfa.ts)
import { supabase } from '../supabase'

/**
 * Sets the person's own password and clears the "must change password" flag
 * (makro_password_changed refuses while the temporary password is still in use).
 */
export async function changePassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw new Error('เปลี่ยนรหัสผ่านไม่สำเร็จ ลองใหม่อีกครั้ง')
  const { error: e2 } = await supabase.rpc('makro_password_changed')
  if (e2) throw new Error('เปลี่ยนรหัสผ่านไม่สำเร็จ ลองใหม่อีกครั้ง')
}
