-- Người dùng tự xoá tài khoản của mình trong app.
-- Xoá dòng ở auth.users thì mọi dòng trong public.records của người đó bị xoá theo (on delete cascade).
-- Tệp ảnh nằm ở Storage, SQL không xoá được: app phải xoá ảnh trước. Còn ảnh thì hàm trả về false
-- và không xoá gì, để không bao giờ có ảnh mồ côi của một tài khoản đã biến mất.
create or replace function public.delete_my_account()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not authenticated';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'photos' and name like me::text || '/%') then
    return false;
  end if;
  delete from auth.users where id = me;
  return true;
end;
$$;

revoke execute on function public.delete_my_account() from public;
revoke execute on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;
